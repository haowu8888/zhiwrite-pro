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

test('retired manual approval and proof endpoints are not mounted', async () => {
  const context = createTestApp();
  await loginUser(context);

  const orderResponse = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201);

  await request(context.app)
    .post(`/api/admin/recharge-orders/${orderResponse.body.order.id}/approve`)
    .expect(404);

  await request(context.app)
    .get(`/api/admin/recharge-orders/${orderResponse.body.order.id}/proof`)
    .expect(404);

  context.db.close();
});

test('admin expired filter includes unpaid orders past expiry', async () => {
  const context = createTestApp();
  await loginUser(context);

  const orderResponse = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);

  context.db.prepare(`
    UPDATE recharge_orders
    SET expires_at = '2000-01-01T00:00:00.000Z'
    WHERE id = ?
  `).run(orderResponse.body.order.id);

  const response = await request(context.app)
    .get('/api/admin/recharge-orders?status=expired')
    .expect(200);

  assert.equal(response.body.orders.length, 1);
  assert.equal(response.body.orders[0].status, 'expired');
  context.db.close();
});

test('admin summary reports operational counters', async () => {
  const context = createTestApp();
  await loginUser(context);

  const response = await request(context.app).get('/api/admin/summary').expect(200);

  assert.equal(response.body.summary.users.total, 1);
  assert.equal(response.body.summary.points.totalBalance, 2);
  assert.equal(response.body.summary.recharge.totalOrders, 0);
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

test('admin recharge list returns payment method and external trade no', async () => {
  const context = createTestApp();
  await loginUser(context);

  const order = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'alipay' })
    .expect(201);

  context.db.prepare(`
    UPDATE recharge_orders
    SET status = 'paid', external_trade_no = 'EPAY-987654'
    WHERE id = ?
  `).run(order.body.order.id);

  const response = await request(context.app)
    .get('/api/admin/recharge-orders?status=paid')
    .expect(200);

  assert.equal(response.body.orders.length, 1);
  assert.equal(response.body.orders[0].paymentMethod, 'alipay');
  assert.equal(response.body.orders[0].externalTradeNo, 'EPAY-987654');
  context.db.close();
});
