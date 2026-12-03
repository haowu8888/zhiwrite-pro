import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, createUserSession } from './helpers/test-app.js';
import { hashRedeemCode, normalizeRedeemCode } from '../src/features/redeem/redeem-code.js';

const CODE_FORMAT = /^[2-9A-HJKMNP-Z]{4}(?:-[2-9A-HJKMNP-Z]{4}){3}$/;

async function generate(app, body) {
  const res = await request(app).post('/api/admin/redeem/codes').send(body).expect(201);
  return res.body;
}

test('admin generates codes shown once; only hashes are stored', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());

  const batch = await generate(context.app, { points: 35, count: 3, note: '闲鱼 标准包' });
  assert.equal(batch.codes.length, 3);
  batch.codes.forEach((code) => assert.match(code, CODE_FORMAT));
  assert.equal(new Set(batch.codes).size, 3);
  assert.match(batch.batchNo, /^RB\d{8}-[2-9A-Z]{4}$/);

  const rows = context.db.prepare('SELECT code_hash, code_hint, points, batch_note FROM redeem_codes').all();
  assert.equal(rows.length, 3);
  const stored = JSON.stringify(rows);
  batch.codes.forEach((code) => {
    const plain = normalizeRedeemCode(code);
    assert.equal(stored.includes(plain), false);
    assert.ok(rows.some((row) => row.code_hash === hashRedeemCode(plain) && row.code_hint === plain.slice(-4)));
  });

  const audit = context.db.prepare("SELECT target_id, detail_json FROM audit_logs WHERE action = 'redeem_codes_generated'").get();
  assert.equal(audit.target_id, batch.batchNo);
  assert.equal(audit.detail_json.includes(normalizeRedeemCode(batch.codes[0])), false);

  const page = await request(context.app).get('/api/admin/redeem/codes?status=active&keyword=闲鱼').expect(200);
  assert.equal(page.body.meta.total, 3);
  assert.equal(page.body.codes[0].codeHash, undefined);
});

test('generation input is validated', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const cases = [
    { points: 0, count: 1 },
    { points: 1.5, count: 1 },
    { points: 10001, count: 1 },
    { points: 10, count: 0 },
    { points: 10, count: 201 },
    { points: 10, count: 1, note: 'x'.repeat(51) }
  ];
  for (const body of cases) {
    await request(context.app).post('/api/admin/redeem/codes').send(body).expect(400);
  }
  assert.equal(context.db.prepare('SELECT COUNT(*) AS total FROM redeem_codes').get().total, 0);
});

test('user redeems a code once, tolerating case, spaces and dashes', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const [code] = (await generate(context.app, { points: 10, count: 1 })).codes;
  const buyer = createUserSession(context.db, { email: 'buyer@test.local' });

  const typed = ` ${code.toLowerCase().replaceAll('-', ' ')} `;
  const res = await request(context.rawApp).post('/api/redeem').set('Cookie', buyer.cookie)
    .send({ code: typed }).expect(200);
  assert.equal(res.body.points, 10);
  assert.equal(res.body.pointsBalance, 12);

  const ledger = context.db.prepare("SELECT type, points, related_id, note FROM point_ledger WHERE user_id = ? AND type = 'recharge'")
    .get(buyer.user.id);
  assert.equal(ledger.points, 10);
  assert.match(ledger.related_id, /^redeem:\d+$/);
  assert.match(ledger.note, new RegExp(`\\*{4}${code.slice(-4)}`));

  const again = await request(context.rawApp).post('/api/redeem').set('Cookie', buyer.cookie)
    .send({ code }).expect(409);
  assert.equal(again.body.code, 'REDEEM_CODE_USED');

  const other = createUserSession(context.db, { email: 'other@test.local' });
  await request(context.rawApp).post('/api/redeem').set('Cookie', other.cookie).send({ code }).expect(409);
  assert.equal(context.db.prepare('SELECT points_balance FROM users WHERE id = ?').get(other.user.id).points_balance, 2);

  const listed = await request(context.app).get('/api/admin/redeem/codes?status=redeemed').expect(200);
  assert.equal(listed.body.codes[0].redeemedEmail, 'buyer@test.local');
});

test('invalid, malformed and disabled codes credit nothing', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const [code] = (await generate(context.app, { points: 10, count: 1 })).codes;
  const user = createUserSession(context.db, { email: 'u@test.local' });
  const send = (body) => request(context.rawApp).post('/api/redeem').set('Cookie', user.cookie).send(body);

  assert.equal((await send({ code: 'abc' }).expect(400)).body.code, 'REDEEM_CODE_FORMAT');
  assert.equal((await send({ code: 'O0I1-ABCD-EFGH-JKMN' }).expect(400)).body.code, 'REDEEM_CODE_FORMAT');
  assert.equal((await send({ code: 'ABCD-EFGH-JKMN-PQRS' }).expect(400)).body.code, 'REDEEM_CODE_INVALID');

  const { id } = context.db.prepare('SELECT id FROM redeem_codes').get();
  await request(context.app).post(`/api/admin/redeem/codes/${id}/disable`).expect(200);
  await request(context.app).post(`/api/admin/redeem/codes/${id}/disable`).expect(409);
  assert.equal((await send({ code }).expect(400)).body.code, 'REDEEM_CODE_DISABLED');

  assert.equal(context.db.prepare('SELECT points_balance FROM users WHERE id = ?').get(user.user.id).points_balance, 2);
  assert.equal(context.db.prepare("SELECT COUNT(*) AS total FROM audit_logs WHERE action = 'redeem_code_disabled'").get().total, 1);
});

test('repeated failed attempts are rate limited per user', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const user = createUserSession(context.db, { email: 'guess@test.local' });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await request(context.rawApp).post('/api/redeem').set('Cookie', user.cookie)
      .send({ code: 'ABCD-EFGH-JKMN-PQRS' }).expect(400);
  }
  await request(context.rawApp).post('/api/redeem').set('Cookie', user.cookie)
    .send({ code: 'ABCD-EFGH-JKMN-PQRS' }).expect(429);
});

test('purchase link is admin-only, validated and exposed to signed-in users', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const user = createUserSession(context.db, { email: 'u@test.local' });

  await request(context.app).put('/api/admin/redeem/settings').send({ purchaseUrl: 'javascript:alert(1)' }).expect(400);
  await request(context.app).put('/api/admin/redeem/settings')
    .send({ purchaseUrl: 'https://m.tb.cn/shop' }).expect(200);
  const config = await request(context.rawApp).get('/api/redeem/config').set('Cookie', user.cookie).expect(200);
  assert.equal(config.body.purchaseUrl, 'https://m.tb.cn/shop');

  await request(context.rawApp).put('/api/admin/redeem/settings').set('Cookie', user.cookie)
    .send({ purchaseUrl: '' }).expect(403);
  await request(context.rawApp).post('/api/admin/redeem/codes').set('Cookie', user.cookie)
    .send({ points: 10, count: 1 }).expect(403);
  await request(context.rawApp).post('/api/redeem').send({ code: 'ABCD-EFGH-JKMN-PQRS' }).expect(401);
});
