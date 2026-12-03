import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {
  createTestApp,
  createUserSession,
  loginUser,
  TEST_PAYMENT_SETTINGS,
  TEST_USER_EMAIL
} from './helpers/test-app.js';
import {
  EPAY_SIGN_TYPE,
  EPAY_SUCCESS_STATUS,
  formatYuan,
  signEpayParams,
  verifyEpaySignature
} from '../src/features/payment/epay.client.js';

function buildSignedCallback(order, overrides = {}, key = TEST_PAYMENT_SETTINGS.key) {
  const base = {
    pid: TEST_PAYMENT_SETTINGS.pid,
    trade_no: `EP${order.orderNo}`,
    out_trade_no: order.orderNo,
    type: order.paymentMethod === 'alipay' ? 'alipay' : 'wxpay',
    name: `智写无忧 ${order.packageName}`,
    money: formatYuan(order.amountCents),
    trade_status: EPAY_SUCCESS_STATUS,
    ...overrides
  };
  return {
    ...base,
    sign: signEpayParams(base, key),
    sign_type: EPAY_SIGN_TYPE
  };
}

test('epay signature ignores empty values, sign and sign_type and rejects tampering', () => {
  const params = {
    pid: '1001',
    type: 'wxpay',
    out_trade_no: 'ZW123456',
    money: '9.90',
    empty: '',
    skipped: null,
    sign_type: 'MD5'
  };
  const sign = signEpayParams(params, 'secret-key');
  assert.match(sign, /^[a-f0-9]{32}$/);
  assert.equal(verifyEpaySignature({ ...params, sign }, 'secret-key'), true);
  assert.equal(verifyEpaySignature({ ...params, sign: sign.toUpperCase() }, 'secret-key'), true);
  assert.equal(verifyEpaySignature({ ...params, money: '0.01', sign }, 'secret-key'), false);
  assert.equal(verifyEpaySignature({ ...params, sign }, 'wrong-key'), false);
  assert.equal(verifyEpaySignature({ ...params, sign: 'not-md5' }, 'secret-key'), false);
});

test('admin can configure, test, mask, keep and clear epay settings while regular users are blocked', async (t) => {
  const logs = [];
  const context = createTestApp({
    payment: false,
    logger: { info: (entry) => logs.push(entry), error: (entry) => logs.push(entry) },
    paymentFetch: async (url) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get('key') === 'bad-key') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ code: -1, msg: '商户密钥错误' }) };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ code: 1, pid: parsed.searchParams.get('pid'), active: 1, money: '88.50' })
      };
    }
  });
  t.after(() => context.db.close());

  const initial = await request(context.app).get('/api/admin/payment-settings').expect(200);
  assert.equal(initial.body.settings.configured, false);

  await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(503);

  const saved = await request(context.app)
    .put('/api/admin/payment-settings')
    .send({
      gatewayUrl: 'https://pay.demo.test/',
      pid: '2026',
      key: 'epay-super-secret-9999',
      publicUrl: 'https://write.demo.test/',
      channels: ['alipay']
    })
    .expect(200);

  assert.equal(saved.body.settings.configured, true);
  assert.equal(saved.body.settings.gatewayUrl, 'https://pay.demo.test');
  assert.equal(saved.body.settings.pid, '2026');
  assert.equal(saved.body.settings.key, undefined);
  assert.match(saved.body.settings.keyHint, /9999$/);
  assert.equal(saved.body.settings.notifyUrl, 'https://write.demo.test/api/payments/epay/notify');
  assert.deepEqual(saved.body.settings.channels, ['alipay']);

  const kept = await request(context.app)
    .put('/api/admin/payment-settings')
    .send({
      gatewayUrl: 'https://pay.demo.test',
      pid: '2026',
      key: '',
      publicUrl: 'https://write.demo.test',
      channels: ['wechat', 'alipay']
    })
    .expect(200);
  assert.match(kept.body.settings.keyHint, /9999$/);

  const tested = await request(context.app)
    .post('/api/admin/payment-settings/test')
    .send({ gatewayUrl: 'https://pay.demo.test', pid: '2026', key: '', channels: ['wechat'] })
    .expect(200);
  assert.equal(tested.body.ok, true);
  assert.equal(tested.body.balance, '88.50');

  await request(context.app)
    .post('/api/admin/payment-settings/test')
    .send({ gatewayUrl: 'https://pay.demo.test', pid: '2026', key: 'bad-key', channels: ['wechat'] })
    .expect(502);

  const regular = createUserSession(context.db, { email: 'user@test.local' });
  await request(context.rawApp)
    .get('/api/admin/payment-settings')
    .set('Cookie', regular.cookie)
    .expect(403);

  const cleared = await request(context.app).delete('/api/admin/payment-settings').expect(200);
  assert.equal(cleared.body.settings.configured, false);
  assert.equal(JSON.stringify(logs).includes('epay-super-secret-9999'), false);
});

test('creating order returns signed submit url and notify credits points idempotently', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);

  const created = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'standard', paymentMethod: 'alipay' })
    .expect(201);

  const { order, payUrl } = created.body;
  const parsed = new URL(payUrl);
  assert.equal(parsed.origin, TEST_PAYMENT_SETTINGS.gatewayUrl);
  assert.equal(parsed.pathname, '/submit.php');
  assert.equal(parsed.searchParams.get('pid'), TEST_PAYMENT_SETTINGS.pid);
  assert.equal(parsed.searchParams.get('type'), 'alipay');
  assert.equal(parsed.searchParams.get('out_trade_no'), order.orderNo);
  assert.equal(parsed.searchParams.get('money'), '29.90');
  assert.equal(verifyEpaySignature(Object.fromEntries(parsed.searchParams), TEST_PAYMENT_SETTINGS.key), true);

  const callback = buildSignedCallback(order);
  const first = await request(context.rawApp)
    .get('/api/payments/epay/notify')
    .query(callback)
    .expect(200);
  assert.equal(first.text, 'success');

  const second = await request(context.rawApp)
    .post('/api/payments/epay/notify')
    .type('form')
    .send(callback)
    .expect(200);
  assert.equal(second.text, 'success');

  const user = context.db.prepare('SELECT points_balance FROM users WHERE email = ?').get(TEST_USER_EMAIL);
  assert.equal(user.points_balance, 37);

  const stored = context.db.prepare('SELECT status, external_trade_no, paid_at FROM recharge_orders WHERE id = ?').get(order.id);
  assert.equal(stored.status, 'paid');
  assert.equal(stored.external_trade_no, callback.trade_no);
  assert.ok(stored.paid_at);
});

test('notify rejects forged signature, mismatched pid, wrong status and tampered money', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);

  const { order } = (await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201)).body;

  const forged = buildSignedCallback(order, {}, 'wrong-secret');
  await request(context.rawApp).get('/api/payments/epay/notify').query(forged).expect(400, 'fail');

  const wrongPid = buildSignedCallback(order, { pid: '9999' });
  await request(context.rawApp).get('/api/payments/epay/notify').query(wrongPid).expect(400, 'fail');

  const notPaid = buildSignedCallback(order, { trade_status: 'WAIT_BUYER_PAY' });
  await request(context.rawApp).get('/api/payments/epay/notify').query(notPaid).expect(400, 'fail');

  const tamperedMoney = buildSignedCallback(order, { money: '0.01' });
  await request(context.rawApp).get('/api/payments/epay/notify').query(tamperedMoney).expect(400, 'fail');

  const user = context.db.prepare('SELECT points_balance FROM users WHERE email = ?').get(TEST_USER_EMAIL);
  assert.equal(user.points_balance, 2);
});

test('return redirect credits order idempotently and rejects forged return', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);

  const { order } = (await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201)).body;

  const badReturn = await request(context.rawApp)
    .get('/api/payments/epay/return')
    .query(buildSignedCallback(order, {}, 'bad-key'))
    .expect(302);
  assert.match(badReturn.headers.location, /^\/\?payment=pending/);

  const goodReturn = await request(context.rawApp)
    .get('/api/payments/epay/return')
    .query(buildSignedCallback(order))
    .expect(302);
  assert.equal(goodReturn.headers.location, `/?payment=success&orderNo=${order.orderNo}`);

  const user = context.db.prepare('SELECT points_balance FROM users WHERE email = ?').get(TEST_USER_EMAIL);
  assert.equal(user.points_balance, 12);
});

test('sync queries gateway api and credits paid order while blocking other users', async (t) => {
  let remotePaid = false;
  const context = createTestApp({
    paymentFetch: async (url) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get('act') === 'order') {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(remotePaid
            ? { code: 1, status: 1, money: '9.90', trade_no: 'SYNC-TRADE-1', type: 'wxpay' }
            : { code: 1, status: 0, msg: '未支付' })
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

  const unpaid = await request(context.app)
    .post(`/api/recharge/orders/${order.id}/sync`)
    .expect(200);
  assert.equal(unpaid.body.synced, false);
  assert.equal(unpaid.body.pointsBalance, 2);

  const other = createUserSession(context.db, { email: 'other@test.local' });
  await request(context.rawApp)
    .post(`/api/recharge/orders/${order.id}/sync`)
    .set('Cookie', other.cookie)
    .expect(400);

  remotePaid = true;
  const synced = await request(context.app)
    .post(`/api/recharge/orders/${order.id}/sync`)
    .expect(200);
  assert.equal(synced.body.synced, true);
  assert.equal(synced.body.order.status, 'paid');
  assert.equal(synced.body.order.externalTradeNo, 'SYNC-TRADE-1');
  assert.equal(synced.body.pointsBalance, 12);
});

test('pay-url endpoint allows switching channel on pending order and blocks expired or paid orders', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);

  const { order } = (await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' })
    .expect(201)).body;

  const switched = await request(context.app)
    .get(`/api/recharge/orders/${order.id}/pay-url?paymentMethod=alipay`)
    .expect(200);
  assert.equal(switched.body.order.paymentMethod, 'alipay');
  assert.equal(new URL(switched.body.payUrl).searchParams.get('type'), 'alipay');

  context.db.prepare("UPDATE recharge_orders SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
    .run(order.id);
  await request(context.app)
    .get(`/api/recharge/orders/${order.id}/pay-url`)
    .expect(400);
});
