import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_USER_EMAIL, loginUser } from './helpers/test-app.js';

test('process estimate rounds chars up by thousand', async () => {
  const context = createTestApp();
  await loginUser(context);

  const one = await request(context.app)
    .post('/api/process/estimate')
    .send({ text: 'a'.repeat(1000) })
    .expect(200);
  const two = await request(context.app)
    .post('/api/process/estimate')
    .send({ text: 'a'.repeat(1001) })
    .expect(200);

  assert.equal(one.body.pointsRequired, 1);
  assert.equal(two.body.pointsRequired, 2);
  context.db.close();
});

test('successful processing consumes points and hides ai key from frontend', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '改写结果' } }] })
    })
  });
  await loginUser(context);

  const response = await request(context.app)
    .post('/api/process')
    .send({ text: '短文内容' })
    .expect(200);

  assert.equal(response.body.output, '改写结果');
  assert.equal(response.body.pointsCharged, 1);
  assert.equal(JSON.stringify(response.body).includes('test-ai-key'), false);

  const balance = context.db
    .prepare('SELECT points_balance FROM users WHERE email = ?')
    .get(TEST_USER_EMAIL)
    .points_balance;
  assert.equal(balance, 1);

  context.db.close();
});

test('process sends rewrite options and protected terms to ai', async () => {
  let requestBody = null;
  const context = createTestApp({
    aiFetch: async (url, init) => {
      requestBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: '改写结果' } }] })
      };
    }
  });
  await loginUser(context);

  await request(context.app)
    .post('/api/process')
    .send({
      text: 'React API 文档',
      protect: 'React, API',
      mode: 'academic',
      tone: 'formal',
      length: 'keep'
    })
    .expect(200);

  const prompt = requestBody.messages.map((item) => item.content).join('\n');
  assert.match(prompt, /保护词必须原样保留.*React、API/);
  assert.match(prompt, /学术降重/);
  assert.match(prompt, /语气正式/);
  assert.match(prompt, /篇幅与原文基本一致/);
  assert.match(prompt, /不使用 Markdown/);
  assert.match(prompt, /只输出改写后的正文/);
  assert.doesNotMatch(prompt, /mode: |academic/);
  context.db.close();
});

test('async process job returns status and final output', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '异步改写结果' } }] })
    })
  });
  await loginUser(context);

  const created = await request(context.app)
    .post('/api/process/jobs')
    .send({ text: '异步原文', mode: 'academic', tone: 'formal', length: 'keep' })
    .expect(202);

  assert.equal(created.body.jobs[0].status, 'processing');
  assert.equal(Number.isInteger(created.body.jobs[0].id), true);

  const completed = await waitForJob(context, created.body.jobs[0].id);
  assert.equal(completed.status, 'succeeded');
  assert.equal(completed.output, '异步改写结果');
  assert.equal(completed.pointsCharged, 1);
  context.db.close();
});

async function waitForJob(context, jobId) {
  for (let index = 0; index < 20; index += 1) {
    const response = await request(context.app)
      .get(`/api/process/jobs/${jobId}`)
      .expect(200);
    if (response.body.job.status !== 'processing') {
      return response.body.job;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('job did not finish');
}
