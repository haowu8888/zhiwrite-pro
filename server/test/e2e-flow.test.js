import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, loginUser, TEST_PAYMENT_SETTINGS } from './helpers/test-app.js';
import { EPAY_SIGN_TYPE, EPAY_SUCCESS_STATUS, formatYuan, signEpayParams } from '../src/features/payment/epay.client.js';

test('complete automatic epay recharge and process history flow works', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '改写完成' } }] })
    })
  });
  await loginUser(context);

  const created = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201);

  const { order } = created.body;
  const notifyParams = {
    pid: TEST_PAYMENT_SETTINGS.pid,
    trade_no: `E2E-${order.orderNo}`,
    out_trade_no: order.orderNo,
    type: 'wxpay',
    name: order.packageName,
    money: formatYuan(order.amountCents),
    trade_status: EPAY_SUCCESS_STATUS
  };
  await request(context.rawApp)
    .get('/api/payments/epay/notify')
    .query({
      ...notifyParams,
      sign: signEpayParams(notifyParams, TEST_PAYMENT_SETTINGS.key),
      sign_type: EPAY_SIGN_TYPE
    })
    .expect(200, 'success');

  const processed = await request(context.app)
    .post('/api/process')
    .send({ text: '短文' })
    .expect(200);

  const history = await request(context.app)
    .get('/api/process/history')
    .expect(200);

  assert.equal(processed.body.output, '改写完成');
  assert.equal(processed.body.balance, 11);
  assert.equal(history.body.items[0].status, 'succeeded');
  assert.equal(history.body.items[0].chargedPoints, 1);
  context.db.close();
});
