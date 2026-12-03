import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_PAYMENT_SETTINGS, TEST_USER_EMAIL, loginUser } from './helpers/test-app.js';
import { EPAY_SIGN_TYPE, EPAY_SUCCESS_STATUS, formatYuan, signEpayParams } from '../src/features/payment/epay.client.js';

function signNotify(order) {
  const params = {
    pid: TEST_PAYMENT_SETTINGS.pid,
    trade_no: `T${order.orderNo}`,
    out_trade_no: order.orderNo,
    type: 'wxpay',
    name: order.packageName,
    money: formatYuan(order.amountCents),
    trade_status: EPAY_SUCCESS_STATUS
  };
  return { ...params, sign: signEpayParams(params, TEST_PAYMENT_SETTINGS.key), sign_type: EPAY_SIGN_TYPE };
}

test('user can create a pending recharge order with payment url', async () => {
  const context = createTestApp();
  await loginUser(context);

  const response = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'standard', paymentMethod: 'wechat' })
    .expect(201);

  assert.equal(response.body.order.status, 'pending_payment');
  assert.equal(response.body.order.amountCents, 2990);
  assert.equal(response.body.order.points, 35);
  assert.equal(response.body.order.paymentMethod, 'wechat');
  assert.match(response.body.payUrl, /\/submit\.php\?/);

  context.db.close();
});

test('user order list shows expired status before maintenance job runs', async () => {
  const context = createTestApp();
  await loginUser(context);

  const orderResponse = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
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

test('epay notify credits points exactly once even on duplicate notifications', async () => {
  const context = createTestApp();
  await loginUser(context);

  const orderResponse = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201);

  const notify = signNotify(orderResponse.body.order);
  await request(context.rawApp).get('/api/payments/epay/notify').query(notify).expect(200, 'success');
  await request(context.rawApp).get('/api/payments/epay/notify').query(notify).expect(200, 'success');

  const balance = context.db
    .prepare('SELECT points_balance FROM users WHERE email = ?')
    .get(TEST_USER_EMAIL)
    .points_balance;

  assert.equal(balance, 12);
  context.db.close();
});

test('order creation rejects invalid or disabled payment method with stable error', async () => {
  const context = createTestApp({ payment: { channels: ['alipay'] } });
  await loginUser(context);

  const invalid = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'cash' })
    .expect(400);
  assert.equal(invalid.body.code, 'PAYMENT_METHOD_INVALID');

  const disabled = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(400);
  assert.equal(disabled.body.code, 'PAYMENT_METHOD_INVALID');

  context.db.close();
});

test('retired manual proof upload endpoint is no longer mounted', async () => {
  const context = createTestApp();
  await loginUser(context);

  const orderResponse = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201);

  await request(context.app)
    .post(`/api/recharge/orders/${orderResponse.body.order.id}/proof`)
    .expect(404);

  context.db.close();
});
