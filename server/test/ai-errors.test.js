import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_USER_EMAIL, loginUser } from './helpers/test-app.js';

const INVALID_AI_RESPONSES = Object.freeze([
  ['invalid JSON', '<html>upstream error</html>'],
  ['plain text', 'unstructured result'],
  ['provider error', JSON.stringify({ error: { message: 'provider error' } })],
  ['missing choices', '{}'],
  ['empty choices', JSON.stringify({ choices: [] })],
  ['empty content', JSON.stringify({ choices: [{ message: { content: '' } }] })],
  ['whitespace content', JSON.stringify({ choices: [{ message: { content: '  \n' } }] })],
  ['non-string content', JSON.stringify({ choices: [{ message: { content: { text: 'result' } } }] })],
  ['error with content', JSON.stringify({ error: { message: 'provider error' },
    choices: [{ message: { content: 'result' } }] })]
]);

function assertUnchargedFailure(context) {
  const user = context.db.prepare('SELECT points_balance FROM users WHERE email = ?').get(TEST_USER_EMAIL);
  const job = context.db.prepare('SELECT status, charged_points, output_text FROM process_jobs').get();
  const charges = context.db.prepare("SELECT COUNT(*) AS count FROM point_ledger WHERE type = 'consume'").get();
  assert.equal(user.points_balance, 2);
  assert.equal(job.status, 'failed');
  assert.equal(job.charged_points, 0);
  assert.equal(job.output_text, null);
  assert.equal(charges.count, 0);
}

for (const [description, rawResponse] of INVALID_AI_RESPONSES) {
  test(`AI ${description} fails without charging or saving a successful result`, async (t) => {
    const context = createTestApp({ aiFetch: async () => ({
      ok: true, status: 200, text: async () => rawResponse
    }) });
    t.after(() => context.db.close());
    await loginUser(context);
    const response = await request(context.app).post('/api/process').send({ text: '原文' }).expect(502);
    assert.equal(response.body.code, 'AI_INVALID_RESPONSE');
    assertUnchargedFailure(context);
  });
}

test('invalid asynchronous AI response fails the job and allows a later valid submission', async (t) => {
  let rawResponse = JSON.stringify({ choices: [{ message: { content: '' } }] });
  const context = createTestApp({ aiFetch: async () => ({
    ok: true, status: 200, text: async () => rawResponse
  }) });
  t.after(() => context.db.close());
  await loginUser(context);
  const created = await request(context.app).post('/api/process/jobs').send({ text: '原文' }).expect(202);
  await context.app.locals.waitForJobs();
  const failed = await request(context.app).get(`/api/process/jobs/${created.body.jobs[0].id}`).expect(200);
  assert.match(failed.body.job.errorMessage, /AI 返回格式不正确或内容为空/);
  assertUnchargedFailure(context);

  rawResponse = JSON.stringify({ choices: [{ message: { content: ' 改写结果\n' } }] });
  const retried = await request(context.app).post(`/api/process/history/${created.body.jobs[0].id}/retry`).expect(202);
  await context.app.locals.waitForJobs();
  const completed = await request(context.app).get(`/api/process/jobs/${retried.body.job.id}`).expect(200);
  assert.equal(completed.body.job.status, 'succeeded');
  assert.equal(completed.body.job.output, ' 改写结果\n');
  assert.equal(completed.body.job.pointsCharged, 1);
});

test('ai 401 is exposed as AI_AUTH_FAILED without charging points', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: false,
      status: 401,
      text: async () => 'unauthorized'
    })
  });
  await loginUser(context);

  const response = await request(context.app)
    .post('/api/process')
    .send({ text: '短文' })
    .expect(502);

  const user = context.db
    .prepare('SELECT points_balance FROM users WHERE email = ?')
    .get(TEST_USER_EMAIL);
  assert.equal(response.body.code, 'AI_AUTH_FAILED');
  assert.equal(user.points_balance, 2);
  context.db.close();
});

test('ai 429 is exposed as AI_RATE_LIMITED', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: false,
      status: 429,
      text: async () => 'rate limited'
    })
  });
  await loginUser(context);

  const response = await request(context.app)
    .post('/api/process')
    .send({ text: '短文' })
    .expect(503);

  assert.equal(response.body.code, 'AI_RATE_LIMITED');
  context.db.close();
});
