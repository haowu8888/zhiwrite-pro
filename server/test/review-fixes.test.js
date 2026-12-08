import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_USER_EMAIL } from './helpers/test-app.js';
import { toCsv } from '../src/shared/csv.js';
import { buildSystemPrompt } from '../src/features/process/rewrite.prompts.js';
import { findMissingProtectTerms, parseProtectTerms } from '../src/features/process/protect-terms.js';

function aiReturning(content, captured = []) {
  return async (_url, init) => {
    captured.push(JSON.parse(init.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) };
  };
}

test('csv export neutralises spreadsheet formulas in text cells only', () => {
  const csv = toCsv([
    { note: '=HYPERLINK("http://evil")', points: -5 },
    { note: '+1', points: 3 },
    { note: '@SUM(A1)', points: 0 },
    { note: '普通备注', points: 1 }
  ], [{ key: 'note' }, { key: 'points' }]);
  const lines = csv.split('\n');
  assert.equal(lines[1], `"'=HYPERLINK(""http://evil"")",-5`);
  assert.equal(lines[2], "'+1,3");
  assert.equal(lines[3], "'@SUM(A1),0");
  assert.equal(lines[4], '普通备注,1');
});

test('csv exports follow the active admin filters', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await request(context.app).post('/api/recharge/orders').send({ packageId: 'starter' }).expect(201);
  const register = await request(context.rawApp).post('/api/auth/register')
    .send({ email: 'bob@example.com', password: 'bob-password' }).expect(201);
  const bobCookie = register.headers['set-cookie'][0].split(';')[0];
  await request(context.rawApp).post('/api/recharge/orders').set('Cookie', bobCookie)
    .send({ packageId: 'pro' }).expect(201);

  const filtered = await request(context.app)
    .get('/api/admin/exports/recharge-orders.csv?email=bob').expect(200);
  assert.match(filtered.text, /bob@example\.com/);
  assert.doesNotMatch(filtered.text, new RegExp(TEST_USER_EMAIL));
  const ledger = await request(context.app)
    .get('/api/admin/exports/point-ledger.csv?type=grant&email=bob').expect(200);
  assert.equal(ledger.text.trim().split('\n').length, 2);
});

test('system prompt describes each option in Chinese and demands plain text', () => {
  const prompt = buildSystemPrompt({ mode: 'business', tone: 'concise', length: 'shorter', protect: '' });
  assert.match(prompt, /商务润色/);
  assert.match(prompt, /语言简洁/);
  assert.match(prompt, /70%-85%/);
  assert.match(prompt, /不使用 Markdown/);
  assert.doesNotMatch(prompt, /保护词/);
});

test('protect terms are split on common separators and checked against output', () => {
  assert.deepEqual(parseProtectTerms(' Vue、API，React; Vue  Node.js '), ['Vue', 'API', 'React', 'Node.js']);
  assert.deepEqual(findMissingProtectTerms('Vue、API', '使用 Vue 开发'), ['API']);
  assert.deepEqual(findMissingProtectTerms('Vue', null), []);
});

test('jobs report protect terms missing from the AI output', async (t) => {
  const context = createTestApp({ aiFetch: aiReturning('使用 Vue 框架的改写') });
  t.after(() => context.db.close());
  const created = await request(context.app).post('/api/process/jobs')
    .send({ text: 'Vue 和 API 的原文', protect: 'Vue、API' }).expect(202);
  await context.app.locals.waitForJobs();
  const job = await request(context.app).get(`/api/process/jobs/${created.body.jobs[0].id}`).expect(200);
  assert.equal(job.body.job.status, 'succeeded');
  assert.deepEqual(job.body.job.missingProtectTerms, ['API']);
});

test('the AI receives the same trimmed text that is billed and stored', async (t) => {
  const captured = [];
  const context = createTestApp({ aiFetch: aiReturning('改写', captured) });
  t.after(() => context.db.close());
  await request(context.app).post('/api/process').send({ text: '\n  原文内容  \n' }).expect(200);
  assert.equal(captured[0].messages.at(-1).content, '原文内容');
  const stored = context.db.prepare('SELECT input_text, input_chars FROM process_jobs').get();
  assert.equal(stored.input_text, '原文内容');
  assert.equal(stored.input_chars, 4);
});

test('unknown jobs return 404', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const response = await request(context.app).get('/api/process/jobs/999').expect(404);
  assert.equal(response.body.code, 'NOT_FOUND');
  await request(context.app).post('/api/process/history/999/retry').expect(404);
});

test('csp keeps scripts same-origin while allowing user-script inline styles', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const response = await request(context.app).get('/health').expect(200);
  const csp = response.headers['content-security-policy'];
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /style-src 'self' 'unsafe-inline'/);
  assert.match(csp, /frame-ancestors 'none'/);
});
