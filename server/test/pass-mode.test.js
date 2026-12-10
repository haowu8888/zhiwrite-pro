import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_USER_EMAIL, createUserSession } from './helpers/test-app.js';
import { SESSION_COOKIE } from '../src/shared/cookies.js';

const PASS_URL = 'https://pass.test';
const PASS_CONFIG = Object.freeze({ url: PASS_URL, clientId: 'zhiwrite', clientSecret: 's3cret' });
const APP_ORIGIN = 'https://write.test';
const AUTH = `Basic ${Buffer.from('zhiwrite:s3cret').toString('base64')}`;

// 假的 Haowu 通行证：只实现智写用到的应用接口，行为与真服务一致（idemKey 幂等、余额不足 402、退回只退一次）
function fakePass() {
  const state = { users: [], wallet: new Map(), idem: new Map(), codes: new Map(), down: false, calls: [] };
  const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fail = (status, code, message, extra = {}) => reply(status, { error: { code, message, ...extra } });
  const userOut = (u) => ({ id: u.id, email: u.email, displayName: '', role: 'user', status: 'active' });
  const balanceOf = (id) => state.wallet.get(id) || 0;

  function change(userId, delta, idemKey) {
    if (state.idem.has(idemKey)) return reply(200, { balance: balanceOf(userId), duplicate: true });
    if (balanceOf(userId) + delta < 0) {
      return fail(402, 'INSUFFICIENT_POINTS', '余额不足', { balance: balanceOf(userId), need: -delta });
    }
    state.wallet.set(userId, balanceOf(userId) + delta);
    state.idem.set(idemKey, { userId, delta });
    return reply(200, { balance: balanceOf(userId), duplicate: false });
  }

  state.addUser = (email, balance = 0) => {
    const user = { id: 100 + state.users.length, email };
    state.users.push(user);
    state.wallet.set(user.id, balance);
    return user;
  };

  const routes = {
    'POST /oauth/token': (body) => {
      const user = state.codes.get(body.code);
      if (!user || body.redirect_uri !== `${APP_ORIGIN}/auth/callback`) return fail(400, 'OAUTH_CODE_INVALID', '登录授权码无效');
      state.codes.delete(body.code);
      return reply(200, { user: userOut(user), balance: balanceOf(user.id) });
    },
    'POST /api/apps/v1/users/import': (body) => {
      const user = state.users.find((u) => u.email === body.email) || state.addUser(body.email);
      if (body.balance > 0) change(user.id, body.balance, body.idemKey);
      return reply(200, { user: userOut(user), created: true, balance: balanceOf(user.id) });
    },
    'POST /api/apps/v1/wallet/consume': (body) => change(body.userId, -body.amount, body.idemKey),
    'POST /api/apps/v1/wallet/grant': (body) => change(body.userId, body.amount, body.idemKey),
    'POST /api/apps/v1/wallet/refund': (body) => {
      const original = state.idem.get(body.idemKey);
      if (!original) return fail(404, 'CONSUME_NOT_FOUND', '找不到这笔扣费');
      return change(original.userId, -original.delta, `refund:${body.idemKey}`);
    }
  };

  state.fetch = async (url, init) => {
    const { pathname } = new URL(url);
    state.calls.push(`${init.method} ${pathname}`);
    if (state.down) throw new TypeError('fetch failed');
    if (init.headers.authorization !== AUTH) return fail(401, 'APP_AUTH_FAILED', '应用凭据不对');
    const userMatch = pathname.match(/^\/api\/apps\/v1\/users\/(\d+)$/);
    if (userMatch) return reply(200, { user: {}, balance: balanceOf(Number(userMatch[1])) });
    const route = routes[`${init.method} ${pathname}`];
    return route ? route(init.body ? JSON.parse(init.body) : {}) : fail(404, 'NOT_FOUND', pathname);
  };
  return state;
}

function createPassApp(overrides = {}) {
  const pass = fakePass();
  const context = createTestApp({
    config: { appOrigin: APP_ORIGIN, pass: PASS_CONFIG },
    passFetch: pass.fetch,
    ...overrides
  });
  return { ...context, pass, passAccounts: context.rawApp.locals.passAccounts };
}

async function passLogin(context, email) {
  const start = await request(context.rawApp).get('/auth/login?return=/?view=paper').expect(302);
  const location = new URL(start.headers.location);
  assert.equal(`${location.origin}${location.pathname}`, `${PASS_URL}/oauth/authorize`);
  assert.equal(location.searchParams.get('redirect_uri'), `${APP_ORIGIN}/auth/callback`);
  const stateCookie = start.headers['set-cookie'][0].split(';')[0];
  const user = context.pass.users.find((u) => u.email === email) || context.pass.addUser(email);
  context.pass.codes.set(`code-${user.id}`, user);
  const back = await request(context.rawApp)
    .get(`/auth/callback?code=code-${user.id}&state=${location.searchParams.get('state')}`)
    .set('Cookie', stateCookie)
    .expect(302);
  const session = (back.headers['set-cookie'] || []).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return { back, cookie: session?.split(';')[0], passUser: user };
}

const localUser = (db, email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);

test('通行证模式：老账号迁移，单点登录关联原账号，本站登录注册关闭', async () => {
  const context = createPassApp();
  context.db.prepare("INSERT INTO users (email, role, points_balance) VALUES ('legacy@local', 'user', 7)").run();

  const results = await context.passAccounts.migrateAll();
  assert.deepEqual(results.map((r) => [r.email, r.ok, r.balance]), [[TEST_USER_EMAIL, true, 2]], '没密码的老账号不迁');
  assert.deepEqual(await context.passAccounts.migrateAll(), [], '迁过的不再迁');

  const config = await request(context.rawApp).get('/api/auth/config').expect(200);
  assert.equal(config.body.pass.shopUrl, `${PASS_URL}/#shop`);
  await request(context.rawApp).post('/api/auth/login').send({ email: TEST_USER_EMAIL, password: 'x'.repeat(8) }).expect(410);
  await request(context.rawApp).post('/api/auth/register').send({ email: 'n@b.com', password: 'x'.repeat(8) }).expect(410);

  const { back, cookie } = await passLogin(context, TEST_USER_EMAIL);
  assert.equal(back.headers.location, '/?view=paper');
  context.pass.wallet.set(context.pass.users[0].id, 30);
  const me = await request(context.rawApp).get('/api/me').set('Cookie', cookie).expect(200);
  assert.equal(me.body.user.email, TEST_USER_EMAIL);
  assert.equal(me.body.user.role, 'admin', '原来的管理员还是管理员');
  assert.equal(me.body.user.pointsBalance, 30, '余额以通行证为准');
  context.db.close();
});

test('通行证模式：state 不对拒绝；新用户建号；没密码的老账号按邮箱转入余额', async () => {
  const context = createPassApp();
  const start = await request(context.rawApp).get('/auth/login?return=//evil.test').expect(302);
  const bad = await request(context.rawApp).get('/auth/callback?code=x&state=wrong')
    .set('Cookie', start.headers['set-cookie'][0].split(';')[0]).expect(302);
  assert.match(bad.headers.location, /^\/\?loginError=/, '跳回本站，不跳外站');

  const fresh = await passLogin(context, 'new@b.com');
  assert.ok(fresh.cookie);
  assert.equal(localUser(context.db, 'new@b.com').pass_user_id, fresh.passUser.id);
  assert.equal(localUser(context.db, 'new@b.com').role, 'user');

  context.db.prepare("INSERT INTO users (email, role, points_balance) VALUES ('legacy@local', 'user', 7)").run();
  const legacy = await passLogin(context, 'legacy@local');
  assert.equal(context.pass.wallet.get(legacy.passUser.id), 7);
  await passLogin(context, 'legacy@local');
  assert.equal(context.pass.wallet.get(legacy.passUser.id), 7, '只转一次');
  context.db.close();
});

test('通行证模式：改写成功才扣通行证积分，余额不足任务失败，通行证连不上不开始', async () => {
  const hooks = { duringAi: () => {} };
  const context = createPassApp({
    aiFetch: async () => {
      hooks.duringAi();
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: '改写结果' } }] }) };
    }
  });
  await context.passAccounts.migrateAll();
  const { cookie, passUser } = await passLogin(context, TEST_USER_EMAIL);
  const send = (path, body) => request(context.rawApp).post(path).set('Cookie', cookie).send(body);

  const done = await send('/api/process', { text: '短文内容' }).expect(200);
  assert.equal(done.body.balance, 1);
  assert.equal(context.pass.wallet.get(passUser.id), 1);
  const ledger = context.db.prepare("SELECT type, points, balance_after FROM point_ledger WHERE type = 'consume'").all();
  assert.deepEqual(ledger.map((r) => [r.type, r.points, r.balance_after]), [['consume', -1, 1]]);

  // 生成期间余额在别处被花光：通行证拒绝扣费，任务失败，本地不记扣费
  hooks.duringAi = () => context.pass.wallet.set(passUser.id, 0);
  await send('/api/process', { text: '再来一段' }).expect(400);
  hooks.duringAi = () => {};
  assert.equal(localUser(context.db, TEST_USER_EMAIL).points_balance, 0);
  assert.equal(context.db.prepare("SELECT COUNT(*) AS n FROM point_ledger WHERE type = 'consume'").get().n, 1);
  assert.equal(context.db.prepare("SELECT status FROM process_jobs ORDER BY id DESC").get().status, 'failed');

  // 用户在通行证充了值，本地缓存还是 0：提交前先刷新余额，不会误报余额不足
  context.pass.wallet.set(passUser.id, 2);
  await send('/api/process', { text: '第三段' }).expect(200);
  assert.equal(context.pass.wallet.get(passUser.id), 1);

  context.pass.wallet.set(passUser.id, 5);
  context.pass.down = true;
  const down = await send('/api/process', { text: '短文内容' }).expect(502);
  assert.equal(down.body.code, 'PASS_UNAVAILABLE');
  assert.equal(context.db.prepare("SELECT COUNT(*) AS n FROM process_jobs").get().n, 3, '连不上通行证不调 AI');
  context.db.close();
});

test('通行证模式：兑换码和后台调账走通行证；入账失败兑换码可重兑；在线充值搬走', async () => {
  const context = createPassApp();
  await context.passAccounts.migrateAll();
  const { cookie, passUser } = await passLogin(context, TEST_USER_EMAIL);
  const send = (path, body) => request(context.rawApp).post(path).set('Cookie', cookie).send(body);

  const { codes } = (await send('/api/admin/redeem/codes', { points: 5, count: 2 }).expect(201)).body;
  assert.equal((await send('/api/redeem', { code: codes[0] }).expect(200)).body.pointsBalance, 7);
  await send('/api/redeem', { code: codes[0] }).expect(409);
  context.pass.down = true;
  await send('/api/redeem', { code: codes[1] }).expect(502);
  context.pass.down = false;
  assert.equal((await send('/api/redeem', { code: codes[1] }).expect(200)).body.pointsBalance, 12, '入账失败的码可以重新兑换');

  const userId = localUser(context.db, TEST_USER_EMAIL).id;
  const adjusted = await send(`/api/admin/users/${userId}/adjust-points`, { points: -3, reason: '测试' }).expect(200);
  assert.equal(adjusted.body.pointsBalance, 9);
  await send(`/api/admin/users/${userId}/adjust-points`, { points: -99, reason: '测试' }).expect(400);
  assert.equal(context.pass.wallet.get(passUser.id), 9);
  assert.equal(context.db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'points_adjusted'").get().n, 1);
  await send(`/api/admin/users/${userId}/reset-password`, { password: 'whatever123' }).expect(410);

  const packages = await request(context.rawApp).get('/api/recharge/packages').set('Cookie', cookie).expect(200);
  assert.deepEqual(packages.body.packages, []);
  assert.equal(packages.body.pass.shopUrl, `${PASS_URL}/#shop`);
  await send('/api/recharge/orders', { packageId: 'starter', paymentMethod: 'alipay' }).expect(410);
  context.db.close();
});

test('通行证模式：迁移不了的老会话没有关联，扣费前明确报错', async () => {
  const context = createPassApp();
  const other = createUserSession(context.db, { email: 'old@b.com' });
  const res = await request(context.rawApp).post('/api/process/estimate').set('Cookie', other.cookie)
    .send({ text: '短文' }).expect(409);
  assert.equal(res.body.code, 'PASS_NOT_LINKED');
  context.db.close();
});
