import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, loginUser, TEST_PAYMENT_SETTINGS, TEST_USER_EMAIL } from './helpers/test-app.js';
import {
  EPAY_SIGN_TYPE,
  EPAY_SUCCESS_STATUS,
  formatYuan,
  signEpayParams
} from '../src/features/payment/epay.client.js';

function signNotify(order, tradeNo = `TR-${order.orderNo}`) {
  const params = {
    pid: TEST_PAYMENT_SETTINGS.pid,
    trade_no: tradeNo,
    out_trade_no: order.orderNo,
    type: 'wxpay',
    name: order.packageName,
    money: formatYuan(order.amountCents),
    trade_status: EPAY_SUCCESS_STATUS
  };
  return { ...params, sign: signEpayParams(params, TEST_PAYMENT_SETTINGS.key), sign_type: EPAY_SIGN_TYPE };
}

test('concurrent notify and sync credit recharge points exactly once', async (t) => {
  const context = createTestApp({
    paymentFetch: async (url) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get('act') === 'order') {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            code: 1,
            status: 1,
            money: '9.90',
            trade_no: `TR-${parsed.searchParams.get('out_trade_no')}`,
            type: 'wxpay'
          })
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 1, active: 1 }) };
    }
  });
  t.after(() => context.db.close());
  await loginUser(context);

  const { order } = (await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201)).body;

  const notify = signNotify(order);
  const [n1, n2, s1] = await Promise.all([
    request(context.rawApp).get('/api/payments/epay/notify').query(notify),
    request(context.rawApp).get('/api/payments/epay/notify').query(notify),
    request(context.app).post(`/api/recharge/orders/${order.id}/sync`)
  ]);

  assert.equal(n1.status, 200);
  assert.equal(n2.status, 200);
  assert.equal(s1.status, 200);
  assert.equal(s1.body.synced, true);

  const user = context.db.prepare('SELECT points_balance FROM users WHERE email = ?').get(TEST_USER_EMAIL);
  const ledgerRows = context.db.prepare("SELECT * FROM point_ledger WHERE type = 'recharge'").all();
  assert.equal(user.points_balance, 12);
  assert.equal(ledgerRows.length, 1);
});

test('ledger write failure rolls back order paid status atomically', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);

  const { order } = (await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201)).body;

  context.db.exec(`
    CREATE TRIGGER fail_recharge_ledger
    BEFORE INSERT ON point_ledger
    WHEN NEW.type = 'recharge'
    BEGIN SELECT RAISE(ABORT, 'injected ledger failure'); END;
  `);

  await request(context.rawApp)
    .get('/api/payments/epay/notify')
    .query(signNotify(order))
    .expect(400, 'fail');

  const stored = context.db.prepare('SELECT status, paid_at, external_trade_no FROM recharge_orders WHERE id = ?').get(order.id);
  const user = context.db.prepare('SELECT points_balance FROM users WHERE email = ?').get(TEST_USER_EMAIL);
  assert.equal(stored.status, 'pending_payment');
  assert.equal(stored.paid_at, null);
  assert.equal(stored.external_trade_no, null);
  assert.equal(user.points_balance, 2);
});

test('valid notify can settle an order that just crossed expiry without losing user payment', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);

  const { order } = (await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201)).body;

  context.db.prepare("UPDATE recharge_orders SET status = 'expired', expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
    .run(order.id);

  await request(context.rawApp)
    .get('/api/payments/epay/notify')
    .query(signNotify(order))
    .expect(200, 'success');

  const stored = context.db.prepare('SELECT status FROM recharge_orders WHERE id = ?').get(order.id);
  const user = context.db.prepare('SELECT points_balance FROM users WHERE email = ?').get(TEST_USER_EMAIL);
  assert.equal(stored.status, 'paid');
  assert.equal(user.points_balance, 12);
});
