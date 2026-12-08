import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp } from './helpers/test-app.js';
import { migrate } from '../src/db/migrate.js';
import { createAuthService } from '../src/features/auth/auth.service.js';
import { createPointsService } from '../src/features/points/points.service.js';

const PASSWORD = 'correct-horse-1';
const DAY_MS = 24 * 60 * 60 * 1000;

function anonymousContext(t, overrides = {}) {
  const context = createTestApp({ seedUser: false, ...overrides });
  t.after(() => context.db.close());
  return context;
}

function sessionCookie(response) {
  const header = response.headers['set-cookie']?.find((item) => item.startsWith('zw_session='));
  assert.ok(header, 'response should set the session cookie');
  return header.split(';')[0];
}

async function register(app, email = 'alice@example.com', password = PASSWORD) {
  const response = await request(app).post('/api/auth/register')
    .send({ email, password }).expect(201);
  return { response, cookie: sessionCookie(response) };
}

test('registration creates a user with welcome points and an HttpOnly session', async (t) => {
  const { rawApp, db } = anonymousContext(t);
  const { response, cookie } = await register(rawApp, '  Alice@Example.com ');

  assert.equal(response.body.user.email, 'alice@example.com');
  assert.equal(response.body.user.role, 'admin');
  assert.equal(response.body.user.pointsBalance, 2);
  const header = response.headers['set-cookie'].join(';');
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  assert.doesNotMatch(header, /Secure/);

  const me = await request(rawApp).get('/api/me').set('Cookie', cookie).expect(200);
  assert.equal(me.body.user.email, 'alice@example.com');
  const stored = db.prepare('SELECT password_hash FROM users WHERE email = ?').get('alice@example.com');
  assert.match(stored.password_hash, /^scrypt\$/);
  assert.ok(!stored.password_hash.includes(PASSWORD));
  const ledger = db.prepare('SELECT type, points FROM point_ledger').all().map((row) => ({ ...row }));
  assert.deepEqual(ledger, [{ type: 'grant', points: 2 }]);
});

test('registration rejects duplicates, invalid emails and short passwords', async (t) => {
  const { rawApp } = anonymousContext(t);
  await register(rawApp);
  const duplicate = await request(rawApp).post('/api/auth/register')
    .send({ email: 'ALICE@example.com', password: PASSWORD }).expect(409);
  assert.equal(duplicate.body.code, 'EMAIL_TAKEN');
  const badEmail = await request(rawApp).post('/api/auth/register')
    .send({ email: 'not-an-email', password: PASSWORD }).expect(400);
  assert.equal(badEmail.body.code, 'EMAIL_INVALID');
  const shortPassword = await request(rawApp).post('/api/auth/register')
    .send({ email: 'bob@example.com', password: 'short' }).expect(400);
  assert.equal(shortPassword.body.code, 'PASSWORD_INVALID');
});

test('login verifies the password and logout revokes the session', async (t) => {
  const { rawApp } = anonymousContext(t);
  await register(rawApp);
  const wrong = await request(rawApp).post('/api/auth/login')
    .send({ email: 'alice@example.com', password: 'wrong-password' }).expect(401);
  assert.equal(wrong.body.message, '邮箱或密码错误');
  await request(rawApp).post('/api/auth/login')
    .send({ email: 'nobody@example.com', password: PASSWORD }).expect(401);

  const login = await request(rawApp).post('/api/auth/login')
    .send({ email: 'alice@example.com', password: PASSWORD }).expect(200);
  const cookie = sessionCookie(login);
  await request(rawApp).get('/api/points/balance').set('Cookie', cookie).expect(200);
  await request(rawApp).post('/api/auth/logout').set('Cookie', cookie).expect(204);
  await request(rawApp).get('/api/me').set('Cookie', cookie).expect(401);
});

test('protected endpoints require a session', async (t) => {
  const { rawApp } = anonymousContext(t);
  for (const path of ['/api/me', '/api/points/balance', '/api/process/history', '/api/recharge/orders']) {
    const response = await request(rawApp).get(path).expect(401);
    assert.equal(response.body.code, 'UNAUTHORIZED');
  }
  await request(rawApp).get('/api/me').set('Cookie', 'zw_session=forged-token').expect(401);
});

test('the first account becomes the only admin and later accounts are regular users', async (t) => {
  const { rawApp, db } = anonymousContext(t);
  const first = await register(rawApp, 'first@example.com');
  const second = await register(rawApp, 'second@example.com');
  assert.equal(first.response.body.user.role, 'admin');
  assert.equal(second.response.body.user.role, 'user');
  await request(rawApp).get('/api/admin/users').set('Cookie', first.cookie).expect(200);
  await request(rawApp).get('/api/admin/users').set('Cookie', second.cookie).expect(403);
  assert.throws(
    () => db.prepare("UPDATE users SET role = 'admin' WHERE email = 'second@example.com'").run(),
    /UNIQUE/
  );
});

test('migration demotes the password-less legacy admin so the first real account becomes admin', async (t) => {
  const { rawApp, db } = anonymousContext(t);
  db.exec('DROP INDEX single_admin');
  db.prepare("INSERT INTO users (email, role, points_balance) VALUES ('local@zhiwrite.local', 'admin', 7)").run();
  migrate(db);
  const legacy = db.prepare("SELECT role, points_balance FROM users WHERE email = 'local@zhiwrite.local'").get();
  assert.deepEqual({ ...legacy }, { role: 'user', points_balance: 7 });
  await request(rawApp).post('/api/auth/login')
    .send({ email: 'local@zhiwrite.local', password: PASSWORD }).expect(401);
  const { response } = await register(rawApp);
  assert.equal(response.body.user.role, 'admin');
});

test('the server-side admin password reset targets the single admin', async (t) => {
  const { rawApp, db } = anonymousContext(t);
  const authService = createAuthService({ db, pointsService: createPointsService({ db }) });
  await assert.rejects(authService.resetAdminPassword('new-password-1'), /还没有管理员/);
  const admin = await register(rawApp, 'boss@example.com');
  await register(rawApp, 'staff@example.com');
  const reset = await authService.resetAdminPassword('new-password-1');
  assert.equal(reset.email, 'boss@example.com');
  await request(rawApp).get('/api/me').set('Cookie', admin.cookie).expect(401);
  await request(rawApp).post('/api/auth/login')
    .send({ email: 'boss@example.com', password: 'new-password-1' }).expect(200);
  await request(rawApp).post('/api/auth/login')
    .send({ email: 'staff@example.com', password: PASSWORD }).expect(200);
});

test('sessions expire after thirty days', async (t) => {
  let current = new Date('2026-01-01T00:00:00.000Z');
  const { rawApp } = anonymousContext(t, { now: () => current });
  const { cookie } = await register(rawApp);
  current = new Date(current.getTime() + 29 * DAY_MS);
  await request(rawApp).get('/api/me').set('Cookie', cookie).expect(200);
  current = new Date(current.getTime() + 2 * DAY_MS);
  await request(rawApp).get('/api/me').set('Cookie', cookie).expect(401);
});

test('repeated login failures are rate limited per account', async (t) => {
  const { rawApp } = anonymousContext(t);
  await register(rawApp);
  const attempt = () => request(rawApp).post('/api/auth/login')
    .send({ email: 'alice@example.com', password: 'wrong-password' });
  for (let index = 0; index < 10; index += 1) {
    await attempt().expect(401);
  }
  const limited = await attempt().expect(429);
  assert.equal(limited.body.code, 'TOO_MANY_REQUESTS');
});

test('https origins issue secure session cookies', async (t) => {
  const { rawApp } = anonymousContext(t, { config: { appOrigin: 'https://write.example' } });
  const response = await request(rawApp).post('/api/auth/register')
    .set('Host', 'write.example')
    .send({ email: 'alice@example.com', password: PASSWORD }).expect(201);
  assert.match(response.headers['set-cookie'].join(';'), /Secure/);
});

test('regular users cannot use admin endpoints or see other users data', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const alice = await register(context.rawApp);
  const job = await request(context.app).post('/api/process/jobs')
    .send({ text: '管理员的原文' }).expect(202);
  await context.app.locals.waitForJobs();
  await request(context.app).post('/api/recharge/orders').send({ packageId: 'starter' }).expect(201);

  const admin = await request(context.rawApp).get('/api/admin/users').set('Cookie', alice.cookie).expect(403);
  assert.equal(admin.body.message, '需要管理员权限');
  await request(context.rawApp).get(`/api/process/jobs/${job.body.jobs[0].id}`)
    .set('Cookie', alice.cookie).expect(404);
  await request(context.rawApp).post(`/api/process/history/${job.body.jobs[0].id}/retry`)
    .set('Cookie', alice.cookie).expect(404);
  const history = await request(context.rawApp).get('/api/process/history').set('Cookie', alice.cookie).expect(200);
  assert.deepEqual(history.body.items, []);
  const orders = await request(context.rawApp).get('/api/recharge/orders').set('Cookie', alice.cookie).expect(200);
  assert.deepEqual(orders.body.orders, []);
});

test('admin password reset revokes sessions, enables the new password and is audited', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const alice = await register(context.rawApp);
  const userId = context.db.prepare('SELECT id FROM users WHERE email = ?').get('alice@example.com').id;

  await request(context.rawApp).post(`/api/admin/users/${userId}/reset-password`)
    .set('Cookie', alice.cookie).send({ password: 'new-password-1' }).expect(403);
  await request(context.app).post(`/api/admin/users/${userId}/reset-password`)
    .send({ password: 'short' }).expect(400);
  await request(context.app).post(`/api/admin/users/${userId}/reset-password`)
    .send({ password: 'new-password-1' }).expect(200);

  await request(context.rawApp).get('/api/me').set('Cookie', alice.cookie).expect(401);
  await request(context.rawApp).post('/api/auth/login')
    .send({ email: 'alice@example.com', password: PASSWORD }).expect(401);
  await request(context.rawApp).post('/api/auth/login')
    .send({ email: 'alice@example.com', password: 'new-password-1' }).expect(200);
  const audit = await request(context.app).get('/api/admin/audit-logs').expect(200);
  assert.equal(audit.body.items[0].action, 'password_reset');
  assert.equal(audit.body.meta.total, 1);
  assert.doesNotMatch(audit.body.items[0].detailJson, /new-password/);
});
