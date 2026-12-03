import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_PAYMENT_SETTINGS, TEST_USER_EMAIL, loginUser } from './helpers/test-app.js';
import { EPAY_SIGN_TYPE, EPAY_SUCCESS_STATUS, formatYuan, signEpayParams } from '../src/features/payment/epay.client.js';

test('recharge order moves from pending payment to paid on valid epay callback', async () => {
  const context = createTestApp();
  await loginUser(context);

  const created = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201);

  assert.equal(created.body.order.status, 'pending_payment');

  const notify = {
    pid: TEST_PAYMENT_SETTINGS.pid,
    trade_no: `OP-${created.body.order.orderNo}`,
    out_trade_no: created.body.order.orderNo,
    type: 'wxpay',
    name: created.body.order.packageName,
    money: formatYuan(created.body.order.amountCents),
    trade_status: EPAY_SUCCESS_STATUS
  };
  await request(context.rawApp)
    .get('/api/payments/epay/notify')
    .query({ ...notify, sign: signEpayParams(notify, TEST_PAYMENT_SETTINGS.key), sign_type: EPAY_SIGN_TYPE })
    .expect(200, 'success');

  const orders = await request(context.app).get('/api/recharge/orders').expect(200);
  assert.equal(orders.body.orders[0].status, 'paid');
  context.db.close();
});

test('forged epay callback is rejected without crediting order', async () => {
  const context = createTestApp();
  await loginUser(context);
  const created = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201);

  await request(context.rawApp)
    .get('/api/payments/epay/notify')
    .query({
      pid: TEST_PAYMENT_SETTINGS.pid,
      out_trade_no: created.body.order.orderNo,
      money: '9.90',
      trade_status: EPAY_SUCCESS_STATUS,
      sign: '0'.repeat(32),
      sign_type: EPAY_SIGN_TYPE
    })
    .expect(400, 'fail');

  const orders = await request(context.app).get('/api/recharge/orders').expect(200);
  assert.equal(orders.body.orders[0].status, 'pending_payment');
  context.db.close();
});

test('admin adjustment writes ledger and audit log', async () => {
  const context = createTestApp();
  await loginUser(context);
  const user = context.db.prepare('SELECT id FROM users WHERE email = ?').get(TEST_USER_EMAIL);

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
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201);

  const response = await request(context.app)
    .get(`/api/admin/recharge-orders?status=pending_payment&email=${encodeURIComponent(TEST_USER_EMAIL)}`)
    .expect(200);

  assert.equal(response.body.orders.length, 1);
  context.db.close();
});
