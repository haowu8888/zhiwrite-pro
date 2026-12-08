import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_USER_EMAIL } from './helpers/test-app.js';
import { buildRewriteMessages, buildSystemPrompt } from '../src/features/process/rewrite.prompts.js';

const ACADEMIC = { mode: 'academic', tone: 'formal', length: 'keep', protect: '' };

function recordingAi(reply = (body) => `改写-${body.messages.length}`) {
  const bodies = [];
  const aiFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: reply(body) } }] }) };
  };
  return { bodies, aiFetch };
}

function setBalance(context, points) {
  context.db.prepare('UPDATE users SET points_balance = ? WHERE email = ?').run(points, TEST_USER_EMAIL);
}

const balanceOf = (context) => context.db
  .prepare('SELECT points_balance AS balance FROM users WHERE email = ?').get(TEST_USER_EMAIL).balance;

test('academic prompt keeps terminology and idioms instead of turning them into plain speech', () => {
  const prompt = buildSystemPrompt(ACADEMIC);
  assert.match(prompt, /保持学术书面语体/);
  assert.match(prompt, /成语和四字格.*默认原样保留/);
  assert.match(prompt, /不用“其实、挺、搞、说白了/);
  assert.match(prompt, /变成大白话，禁止/);
  assert.doesNotMatch(prompt, /不堆砌四字词/);
  assert.doesNotMatch(buildSystemPrompt({ ...ACADEMIC, mode: 'plain' }), /保持学术书面语体/);
});

test('each rewrite strategy adds its own focus to the prompt', () => {
  assert.doesNotMatch(buildSystemPrompt(ACADEMIC, { strategy: 'balanced' }), /本版侧重/);
  assert.match(buildSystemPrompt(ACADEMIC, { strategy: 'reorganize' }), /本版侧重：重新论述/);
  assert.match(buildSystemPrompt(ACADEMIC, { strategy: 'restructure' }), /本版侧重：句式重组/);
});

test('refine messages carry the source, the previous version and the new request', () => {
  const messages = buildRewriteMessages({
    text: '原文', options: ACADEMIC, strategy: 'balanced',
    refine: { previousOutput: '上一版', instruction: '第二段再精简' }
  });
  assert.deepEqual(messages.slice(1), [
    { role: 'user', content: '原文' },
    { role: 'assistant', content: '上一版' },
    { role: 'user', content: '修改要求：第二段再精简' }
  ]);
  assert.match(messages[0].content, /这次是再次改稿/);
});

test('three versions run with different strategies and each one is charged', async (t) => {
  const { bodies, aiFetch } = recordingAi((body) => (body.messages[0].content.includes('重新论述') ? '版本B' : '版本A'));
  const context = createTestApp({ aiFetch });
  t.after(() => context.db.close());
  setBalance(context, 5);

  const estimate = await request(context.app).post('/api/process/estimate').send({ text: '原文', versions: 3 }).expect(200);
  assert.equal(estimate.body.pointsRequired, 3);
  const created = await request(context.app).post('/api/process/jobs').send({ text: '原文', versions: 3 }).expect(202);
  assert.deepEqual(created.body.jobs.map((job) => job.strategy), ['balanced', 'reorganize', 'restructure']);
  assert.deepEqual(created.body.jobs.map((job) => job.strategyLabel), ['综合改写', '重新论述', '句式重组']);
  await context.app.locals.waitForJobs();

  assert.equal(bodies.length, 3);
  assert.equal(balanceOf(context), 2);
  const second = await request(context.app).get(`/api/process/jobs/${created.body.jobs[1].id}`).expect(200);
  assert.equal(second.body.job.output, '版本B');
  const notes = context.db.prepare("SELECT note FROM point_ledger WHERE type = 'consume' ORDER BY id").all().map((row) => row.note);
  assert.deepEqual(notes, ['处理 2 字', '处理 2 字（重新论述）', '处理 2 字（句式重组）']);
});

test('versions are rejected when out of range or not affordable', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const tooMany = await request(context.app).post('/api/process/jobs').send({ text: '原文', versions: 4 }).expect(400);
  assert.equal(tooMany.body.message, '版本数只能是 1 到 3');
  await request(context.app).post('/api/process/jobs').send({ text: '原文', versions: 1.5 }).expect(400);
  const poor = await request(context.app).post('/api/process/jobs').send({ text: '原文', versions: 3 }).expect(400);
  assert.equal(poor.body.message, '积分余额不足');
  assert.equal(context.db.prepare('SELECT COUNT(*) AS n FROM process_jobs').get().n, 0);
});

test('a new submission waits until every version of the running batch finishes', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const context = createTestApp({ aiFetch: async () => {
    await gate;
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: '结果' } }] }) };
  } });
  t.after(() => context.db.close());
  setBalance(context, 5);
  await request(context.app).post('/api/process/jobs').send({ text: '原文', versions: 2 }).expect(202);
  const blocked = await request(context.app).post('/api/process/jobs').send({ text: '另一段' }).expect(409);
  assert.equal(blocked.body.message, '已有文本正在处理，请完成后再提交');
  release();
  await context.app.locals.waitForJobs();
});

test('refine rewrites the chosen version by the new request and charges by its length', async (t) => {
  const { bodies, aiFetch } = recordingAi();
  const context = createTestApp({ aiFetch });
  t.after(() => context.db.close());
  setBalance(context, 5);
  const created = await request(context.app).post('/api/process/jobs')
    .send({ text: '原文', mode: 'business', versions: 2 }).expect(202);
  await context.app.locals.waitForJobs();
  const parent = created.body.jobs[1];

  const refined = await request(context.app).post(`/api/process/jobs/${parent.id}/refine`)
    .send({ instruction: '  语气再轻松一点  ' }).expect(202);
  assert.equal(refined.body.job.parentJobId, parent.id);
  assert.equal(refined.body.job.instruction, '语气再轻松一点');
  assert.equal(refined.body.job.strategy, 'reorganize');
  await context.app.locals.waitForJobs();

  const sent = bodies.at(-1);
  assert.match(sent.messages[0].content, /商务润色/);
  assert.match(sent.messages[0].content, /本版侧重：重新论述/);
  assert.deepEqual(sent.messages.slice(1).map((m) => m.content), ['原文', '改写-2', '修改要求：语气再轻松一点']);
  const done = await request(context.app).get(`/api/process/jobs/${refined.body.job.id}`).expect(200);
  assert.equal(done.body.job.status, 'succeeded');
  assert.equal(done.body.job.output, '改写-4');
  assert.equal(done.body.job.inputText, '原文');
  assert.equal(done.body.job.inputChars, '改写-2'.length);

  const retried = await request(context.app).post(`/api/process/history/${refined.body.job.id}/retry`).expect(202);
  assert.equal(retried.body.job.parentJobId, parent.id);
  assert.equal(retried.body.job.instruction, '语气再轻松一点');
  await context.app.locals.waitForJobs();
  assert.equal(balanceOf(context), 1);
});

test('refine refuses empty requests, failed versions and other users\' jobs', async (t) => {
  const context = createTestApp({ aiFetch: async () => ({ ok: false, status: 500, text: async () => '' }) });
  t.after(() => context.db.close());
  const created = await request(context.app).post('/api/process/jobs').send({ text: '原文' }).expect(202);
  await context.app.locals.waitForJobs();
  const jobId = created.body.jobs[0].id;

  const failed = await request(context.app).post(`/api/process/jobs/${jobId}/refine`).send({ instruction: '再改' }).expect(400);
  assert.equal(failed.body.message, '只有处理成功的改稿才能再次修改');
  context.db.prepare("UPDATE process_jobs SET status = 'succeeded', output_text = '结果' WHERE id = ?").run(jobId);
  const empty = await request(context.app).post(`/api/process/jobs/${jobId}/refine`).send({ instruction: '   ' }).expect(400);
  assert.equal(empty.body.message, '请填写这次要怎么改');
  await request(context.app).post(`/api/process/jobs/${jobId}/refine`).send({ instruction: '长'.repeat(501) }).expect(400);

  const other = await request(context.rawApp).post('/api/auth/register')
    .send({ email: 'other@example.com', password: 'other-pass' }).expect(201);
  const cookie = other.headers['set-cookie'][0].split(';')[0];
  await request(context.rawApp).post(`/api/process/jobs/${jobId}/refine`).set('Cookie', cookie)
    .send({ instruction: '再改' }).expect(404);
});
