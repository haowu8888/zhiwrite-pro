import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, loginUser } from './helpers/test-app.js';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00
]);

test('complete local recharge approval process history flow works', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '改写完成' } }] })
    })
  });
  await loginUser(context);

  const order = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);

  await request(context.app)
    .post(`/api/recharge/orders/${order.body.order.id}/proof`)
    .field('paymentMethod', 'wechat')
    .attach('proof', PNG_BYTES, 'proof.png')
    .expect(200);

  await request(context.app)
    .post(`/api/admin/recharge-orders/${order.body.order.id}/approve`)
    .expect(200);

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
