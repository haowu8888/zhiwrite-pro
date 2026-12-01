import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, LOCAL_USER_EMAIL, loginUser } from './helpers/test-app.js';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00
]);

test('recharge order moves from pending payment to proof uploaded', async () => {
  const context = createTestApp();
  await loginUser(context);

  const created = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);

  assert.equal(created.body.order.status, 'pending_payment');

  const uploaded = await request(context.app)
    .post(`/api/recharge/orders/${created.body.order.id}/proof`)
    .field('paymentMethod', 'wechat')
    .attach('proof', PNG_BYTES, 'proof.png')
    .expect(200);

  assert.equal(uploaded.body.order.status, 'proof_uploaded');
  context.db.close();
});

test('fake image proof is rejected by magic number validation', async () => {
  const context = createTestApp();
  await loginUser(context);
  const created = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' });

  await request(context.app)
    .post(`/api/recharge/orders/${created.body.order.id}/proof`)
    .field('paymentMethod', 'wechat')
    .attach('proof', Buffer.from('not an image'), 'proof.png')
    .expect(400);

  context.db.close();
});

test('admin adjustment writes ledger and audit log', async () => {
  const context = createTestApp();
  await loginUser(context);
  const user = context.db.prepare('SELECT id FROM users WHERE email = ?').get(LOCAL_USER_EMAIL);

  await request(context.app)
    .post(`/api/admin/users/${user.id}/adjust-points`)
    .send({ points: 5, reason: '客服补偿' })
    .expect(200);

  const balance = context.db
    .prepare('SELECT points_balance FROM users WHERE id = ?')
    .get(user.id)
    .points_balance;
  const audit = context.db.prepare('SELECT action FROM audit_logs').all();

  assert.equal(balance, 7);
  assert.deepEqual(audit.map((row) => row.action), ['points_adjusted']);
  context.db.close();
});

test('admin recharge list supports status and email filters', async () => {
  const context = createTestApp();
  await loginUser(context);

  await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);

  const response = await request(context.app)
    .get(`/api/admin/recharge-orders?status=pending_payment&email=${encodeURIComponent(LOCAL_USER_EMAIL)}`)
    .expect(200);

  assert.equal(response.body.orders.length, 1);
  context.db.close();
});
