import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, LOCAL_USER_EMAIL, loginUser } from './helpers/test-app.js';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00
]);
const OVERSIZED_PNG_BYTES = Buffer.concat([
  PNG_BYTES,
  Buffer.alloc(5 * 1024 * 1024)
]);

test('user can create a pending recharge order', async () => {
  const context = createTestApp();
  await loginUser(context);

  const response = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'standard' })
    .expect(201);

  assert.equal(response.body.order.status, 'pending_payment');
  assert.equal(response.body.order.amountCents, 2990);
  assert.equal(response.body.order.points, 35);

  context.db.close();
});

test('user order list shows expired status before maintenance job runs', async () => {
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
    .get('/api/recharge/orders')
    .expect(200);

  assert.equal(response.body.orders[0].status, 'expired');
  context.db.close();
});

test('admin approval credits points exactly once', async () => {
  const context = createTestApp();
  await loginUser(context);

  const orderResponse = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);

  await request(context.app)
    .post(`/api/recharge/orders/${orderResponse.body.order.id}/proof`)
    .field('paymentMethod', 'wechat')
    .attach('proof', PNG_BYTES, 'proof.png')
    .expect(200);

  await request(context.app)
    .post(`/api/admin/recharge-orders/${orderResponse.body.order.id}/approve`)
    .expect(200);

  await request(context.app)
    .post(`/api/admin/recharge-orders/${orderResponse.body.order.id}/approve`)
    .expect(409);

  const balance = context.db
    .prepare('SELECT points_balance FROM users WHERE email = ?')
    .get(LOCAL_USER_EMAIL)
    .points_balance;

  assert.equal(balance, 12);
  context.db.close();
});

test('payment proof upload rejects invalid payment method with stable error', async () => {
  const context = createTestApp();
  await loginUser(context);

  const orderResponse = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);

  const response = await request(context.app)
    .post(`/api/recharge/orders/${orderResponse.body.order.id}/proof`)
    .field('paymentMethod', 'cash')
    .attach('proof', PNG_BYTES, 'proof.png')
    .expect(400);

  assert.equal(response.body.code, 'PAYMENT_METHOD_INVALID');
  context.db.close();
});

test('oversized payment proof returns stable payload error', async () => {
  const context = createTestApp();
  await loginUser(context);

  const orderResponse = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);

  const response = await request(context.app)
    .post(`/api/recharge/orders/${orderResponse.body.order.id}/proof`)
    .field('paymentMethod', 'wechat')
    .attach('proof', OVERSIZED_PNG_BYTES, 'proof.png')
    .expect(413);

  assert.equal(response.body.code, 'PAYLOAD_TOO_LARGE');
  assert.equal(typeof response.body.requestId, 'string');
  context.db.close();
});
