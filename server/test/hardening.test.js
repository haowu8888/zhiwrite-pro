import test from 'node:test';
import request from 'supertest';
import { createTestApp, LOCAL_USER_EMAIL, loginUser } from './helpers/test-app.js';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00
]);

test('expired recharge order cannot upload proof or be approved', async () => {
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

  await request(context.app)
    .post(`/api/recharge/orders/${orderResponse.body.order.id}/proof`)
    .field('paymentMethod', 'wechat')
    .attach('proof', PNG_BYTES, 'proof.png')
    .expect(400);

  await request(context.app)
    .post(`/api/admin/recharge-orders/${orderResponse.body.order.id}/approve`)
    .expect(400);

  context.db.close();
});

test('user cannot start a second process job while one is processing', async () => {
  const context = createTestApp();
  await loginUser(context);
  const user = context.db.prepare('SELECT id FROM users WHERE email = ?').get(LOCAL_USER_EMAIL);

  context.db.prepare(`
    INSERT INTO process_jobs (user_id, input_chars, status)
    VALUES (?, 10, 'processing')
  `).run(user.id);

  await request(context.app)
    .post('/api/process')
    .send({ text: '短文' })
    .expect(409);

  context.db.close();
});

test('ai call timeout fails job without charging points', async () => {
  let signalSeen = false;
  let signalWasAborted = false;
  const context = createTestApp({
    config: { aiTimeoutMs: 10 },
    aiFetch: async (url, options) => new Promise((resolve, reject) => {
      signalSeen = Boolean(options.signal);
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
      options.signal.addEventListener('abort', () => {
        signalWasAborted = true;
      });
    })
  });
  await loginUser(context);

  await request(context.app)
    .post('/api/process')
    .send({ text: '短文' })
    .expect(503);

  await request(context.app)
    .get('/api/points/balance')
    .expect(200, { pointsBalance: 2 });

  if (!signalSeen || !signalWasAborted) {
    throw new Error('AI timeout did not use AbortSignal');
  }

  context.db.close();
});
