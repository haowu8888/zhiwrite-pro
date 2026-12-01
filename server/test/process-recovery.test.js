import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, loginUser } from './helpers/test-app.js';
import { recoverInterruptedJobs } from '../src/features/process/process.recovery.js';

const SOURCE = '中断任务的原文';
const RESULT = '改写结果';
const REWRITE_OPTIONS = Object.freeze({ protect: 'API', mode: 'business', tone: 'natural', length: 'keep' });

function deferred() {
  let resolve;
  const promise = new Promise((complete) => { resolve = complete; });
  return { promise, resolve };
}

function successfulResponse() {
  return { ok: true, status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content: RESULT } }] }) };
}

test('startup recovery preserves interrupted source, options and balance and permits retry', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);
  const user = context.db.prepare('SELECT id, points_balance FROM users').get();
  const interrupted = context.db.prepare(`
    INSERT INTO process_jobs (user_id, input_chars, input_text, options_json, status)
    VALUES (?, ?, ?, ?, 'processing')
  `).run(user.id, SOURCE.length, SOURCE, JSON.stringify(REWRITE_OPTIONS));
  context.db.prepare(`
    INSERT INTO process_jobs (user_id, input_chars, input_text, output_text, status)
    VALUES (?, 1, '完成原文', '完成结果', 'succeeded')
  `).run(user.id);

  assert.equal(recoverInterruptedJobs(context.db), 1);
  assert.equal(recoverInterruptedJobs(context.db), 0);
  const recovered = await request(context.app).get(`/api/process/jobs/${interrupted.lastInsertRowid}`).expect(200);
  assert.equal(recovered.body.job.status, 'failed');
  assert.match(recovered.body.job.errorMessage, /服务重启/);
  assert.equal(recovered.body.job.inputText, SOURCE);
  assert.deepEqual(JSON.parse(recovered.body.job.optionsJson), REWRITE_OPTIONS);
  assert.equal(recovered.body.job.pointsCharged, 0);
  assert.equal(context.db.prepare('SELECT points_balance FROM users').get().points_balance, user.points_balance);
  assert.equal(context.db.prepare("SELECT COUNT(*) AS count FROM process_jobs WHERE status = 'succeeded'").get().count, 1);

  await request(context.app).post(`/api/process/history/${interrupted.lastInsertRowid}/retry`).expect(202);
  await context.app.locals.waitForJobs();
  assert.equal(context.db.prepare("SELECT COUNT(*) AS count FROM process_jobs WHERE status = 'processing'").get().count, 0);
});

for (const endpoint of ['/api/process/jobs', '/api/process']) {
  test(`idle wait drains in-flight work submitted through ${endpoint}`, async (t) => {
    const upstream = deferred();
    const started = deferred();
    const context = createTestApp({ aiFetch: async () => {
      started.resolve();
      return upstream.promise;
    } });
    t.after(() => context.db.close());
    await loginUser(context);
    const requestPromise = request(context.app).post(endpoint).send({ text: SOURCE }).then((response) => response);
    await started.promise;
    let drained = false;
    const idle = context.app.locals.waitForJobs().then(() => { drained = true; });
    await Promise.resolve();
    assert.equal(drained, false);
    assert.equal(context.db.prepare('SELECT status FROM process_jobs').get().status, 'processing');
    upstream.resolve(successfulResponse());
    await idle;
    const response = await requestPromise;
    assert.equal(response.status, endpoint.endsWith('/jobs') ? 202 : 200);
    assert.equal(context.db.prepare('SELECT status FROM process_jobs').get().status, 'succeeded');
    assert.equal(context.db.prepare('SELECT points_balance FROM users').get().points_balance, 1);
  });
}

test('a task whose state changed before AI completion rolls back its charge', async (t) => {
  const upstream = deferred();
  const context = createTestApp({ aiFetch: async () => upstream.promise });
  t.after(() => context.db.close());
  await loginUser(context);
  await request(context.app).post('/api/process/jobs').send({ text: SOURCE }).expect(202);
  context.db.exec("UPDATE process_jobs SET status = 'failed', error_message = '任务已中断'");
  upstream.resolve(successfulResponse());
  await context.app.locals.waitForJobs();
  const job = context.db.prepare('SELECT status, error_message, charged_points FROM process_jobs').get();
  assert.equal(job.status, 'failed');
  assert.equal(job.error_message, '任务已中断');
  assert.equal(job.charged_points, 0);
  assert.equal(context.db.prepare('SELECT points_balance FROM users').get().points_balance, 2);
  assert.equal(context.db.prepare("SELECT COUNT(*) AS count FROM point_ledger WHERE type = 'consume'").get().count, 0);
});

test('background failure and failure-state write errors are logged together without secrets', async (t) => {
  const failures = [];
  const context = createTestApp({
    aiFetch: async () => { throw new Error('upstream failed api_key=test-ai-key'); },
    logger: { info() {}, error(entry) { failures.push(entry); } }
  });
  t.after(() => context.db.close());
  await loginUser(context);
  context.db.exec(`
    CREATE TRIGGER reject_failure_state BEFORE UPDATE OF status ON process_jobs
    WHEN NEW.status = 'failed'
    BEGIN SELECT RAISE(ABORT, 'failure state unavailable'); END;
  `);
  await request(context.app).post('/api/process/jobs').send({ text: SOURCE }).expect(202);
  await context.app.locals.waitForJobs();
  const failure = failures.find((entry) => entry.event === 'process_job_failed');
  assert.equal(failure.error.name, 'AggregateError');
  assert.equal(failure.error.errors.length, 2);
  assert.match(JSON.stringify(failure), /upstream failed/);
  assert.match(JSON.stringify(failure), /failure state unavailable/);
  assert.equal(JSON.stringify(failures).includes('test-ai-key'), false);
  assert.equal(context.db.prepare('SELECT points_balance FROM users').get().points_balance, 2);
});
