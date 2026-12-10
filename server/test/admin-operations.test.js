import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_USER_EMAIL, loginUser } from './helpers/test-app.js';

test('local admin can list users and point ledger', async () => {
  const context = createTestApp();
  await loginUser(context);

  const users = await request(context.app).get('/api/admin/users').expect(200);
  const ledger = await request(context.app).get('/api/admin/point-ledger').expect(200);

  assert.equal(users.body.users.length, 1);
  assert.equal(users.body.users[0].email, TEST_USER_EMAIL);
  assert.equal(ledger.body.items.length, 1);
  assert.equal(ledger.body.items[0].email, TEST_USER_EMAIL);
  context.db.close();
});

// 买积分和兑换码都在 Haowu 通行证账号中心，本站的下单、支付回调、兑换码和对应后台接口都已删除。
const RETIRED_SELLING_ENDPOINTS = Object.freeze([
  ['get', '/api/recharge/packages'],
  ['get', '/api/recharge/orders'],
  ['post', '/api/recharge/orders'],
  ['get', '/api/payments/epay/notify'],
  ['get', '/api/payments/epay/return'],
  ['post', '/api/redeem'],
  ['get', '/api/redeem/config'],
  ['get', '/api/admin/recharge-orders'],
  ['get', '/api/admin/exports/recharge-orders.csv'],
  ['get', '/api/admin/recharge-packages'],
  ['get', '/api/admin/payment-settings'],
  ['get', '/api/admin/redeem/codes'],
  ['post', '/api/admin/redeem/codes']
]);

test('retired recharge, payment and redeem endpoints are not mounted', async () => {
  const context = createTestApp();
  await loginUser(context);

  for (const [method, path] of RETIRED_SELLING_ENDPOINTS) {
    const response = await request(context.app)[method](path).send({}).expect(404);
    assert.equal(response.body.code, 'NOT_FOUND', `${method.toUpperCase()} ${path}`);
  }
  context.db.close();
});

test('admin summary reports operational counters', async () => {
  const context = createTestApp();
  await loginUser(context);

  const response = await request(context.app).get('/api/admin/summary').expect(200);

  assert.equal(response.body.summary.users.total, 1);
  assert.equal(response.body.summary.points.totalBalance, 2);
  assert.equal(response.body.summary.recharge, undefined);
  assert.equal(response.body.summary.process.totalJobs, 0);
  context.db.close();
});

test('admin summary includes operations metrics', async () => {
  const context = createTestApp();
  await loginUser(context);

  await request(context.app)
    .post('/api/process')
    .send({ text: '运营指标原文' })
    .expect(200);

  const response = await request(context.app).get('/api/admin/summary').expect(200);

  assert.equal(response.body.summary.process.successRate, 1);
  assert.equal(response.body.summary.process.consumedPoints, 1);
  assert.equal(Number.isFinite(response.body.summary.process.averageDurationMs), true);
  assert.equal(Array.isArray(response.body.summary.process.failures), true);
  context.db.close();
});

test('admin can filter users and point ledger by email and type', async () => {
  const context = createTestApp();
  await loginUser(context);

  const users = await request(context.app)
    .get('/api/admin/users?email=local')
    .expect(200);

  const ledger = await request(context.app)
    .get(`/api/admin/point-ledger?email=${encodeURIComponent(TEST_USER_EMAIL)}&type=grant`)
    .expect(200);

  assert.equal(users.body.users.length, 1);
  assert.equal(users.body.users[0].email, TEST_USER_EMAIL);
  assert.equal(ledger.body.items.length, 1);
  assert.equal(ledger.body.items[0].email, TEST_USER_EMAIL);
  assert.equal(ledger.body.items[0].type, 'grant');
  context.db.close();
});

test('admin list endpoints return paginated results with metadata', async () => {
  const context = createTestApp();
  await loginUser(context);

  const users = await request(context.app)
    .get('/api/admin/users?limit=1&offset=0')
    .expect(200);

  const ledger = await request(context.app)
    .get('/api/admin/point-ledger?limit=1&offset=0')
    .expect(200);

  assert.equal(users.body.users.length, 1);
  assert.deepEqual(users.body.meta, { total: 1, limit: 1, offset: 0 });
  assert.equal(ledger.body.items.length, 1);
  assert.deepEqual(ledger.body.meta, { total: 1, limit: 1, offset: 0 });
  context.db.close();
});

test('admin pagination rejects invalid query values', async () => {
  const context = createTestApp();
  await loginUser(context);

  const response = await request(context.app)
    .get('/api/admin/users?limit=0')
    .expect(400);

  assert.equal(response.body.code, 'BAD_REQUEST');
  context.db.close();
});
