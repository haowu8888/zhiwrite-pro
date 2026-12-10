import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, loginUser } from './helpers/test-app.js';

const TOP_UP_POINTS = 10;

test('admin top-up, process and history flow works', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '改写完成' } }] })
    })
  });
  await loginUser(context);

  await request(context.app)
    .post(`/api/admin/users/${context.user.id}/adjust-points`)
    .send({ points: TOP_UP_POINTS, reason: '线下转账补录' })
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
