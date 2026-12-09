import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, createUserSession, TEST_USER_EMAIL } from './helpers/test-app.js';

const MODES_URL = '/api/admin/rewrite-modes';
const XHS_PROMPT = '改写成小红书笔记口吻，句子短，多用第一人称。';

function recordingAi() {
  const bodies = [];
  const aiFetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: '结果' } }] }) };
  };
  return { bodies, aiFetch };
}

function setBalance(context, points) {
  context.db.prepare('UPDATE users SET points_balance = ? WHERE email = ?').run(points, TEST_USER_EMAIL);
}

async function saveModes(context, modes) {
  return (await request(context.app).put(MODES_URL).send({ modes }).expect(200)).body.modes;
}

test('custom modes are listed to users without their prompts and audited', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const initial = await request(context.app).get(MODES_URL).expect(200);
  assert.deepEqual(initial.body.modes, []);

  const [saved] = await saveModes(context, [{ name: ' 小红书 ', prompt: ` ${XHS_PROMPT} ` }]);
  assert.match(saved.id, /^cm-[a-f0-9]{12}$/);
  assert.equal(saved.name, '小红书');
  assert.equal(saved.prompt, XHS_PROMPT);

  const me = await request(context.app).get('/api/me').expect(200);
  assert.deepEqual(me.body.rewriteModes, [{ id: saved.id, name: '小红书' }]);
  const audit = context.db.prepare("SELECT detail_json FROM audit_logs WHERE action = 'rewrite_modes_updated'").all();
  assert.equal(audit.length, 1);
  assert.doesNotMatch(audit[0].detail_json, /小红书笔记口吻/);
});

test('a custom mode replaces the built-in style rules but keeps tone, protect terms and output rules', async (t) => {
  const { bodies, aiFetch } = recordingAi();
  const context = createTestApp({ aiFetch });
  t.after(() => context.db.close());
  setBalance(context, 5);
  const [mode] = await saveModes(context, [{ name: '小红书', prompt: XHS_PROMPT }]);

  await request(context.app).post('/api/process/jobs')
    .send({ text: '原文', mode: mode.id, tone: 'natural', protect: 'Vue', versions: 2 }).expect(202);
  await context.app.locals.waitForJobs();

  assert.equal(bodies.length, 2);
  const prompt = bodies[1].messages[0].content;
  assert.match(prompt, new RegExp(`改写要求：\\n${XHS_PROMPT}`));
  assert.match(prompt, /本版侧重：重新论述/);
  assert.match(prompt, /语气自然流畅/);
  assert.match(prompt, /保护词必须原样保留.*Vue/);
  assert.match(prompt, /只输出改写后的正文/);
  assert.doesNotMatch(prompt, /改写目标：|写法要求：|改写示例/);
});

test('unknown and deleted custom modes are rejected, including history retry', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  setBalance(context, 5);
  const unknown = await request(context.app).post('/api/process/jobs').send({ text: '原文', mode: 'cm-000000000000' }).expect(400);
  assert.equal(unknown.body.message, '这个改写模式不存在或已被管理员删除，请换一个模式');

  const [mode] = await saveModes(context, [{ name: '小红书', prompt: XHS_PROMPT }]);
  const created = await request(context.app).post('/api/process/jobs').send({ text: '原文', mode: mode.id }).expect(202);
  await context.app.locals.waitForJobs();
  await saveModes(context, []);

  const retry = await request(context.app).post(`/api/process/history/${created.body.jobs[0].id}/retry`).expect(400);
  assert.equal(retry.body.message, '这个改写模式不存在或已被管理员删除，请换一个模式');
  await request(context.app).post(`/api/process/jobs/${created.body.jobs[0].id}/refine`)
    .send({ instruction: '再短一点' }).expect(400);
});

test('saved ids are kept on resave while new or forged ids are regenerated', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const [first] = await saveModes(context, [{ name: 'A', prompt: '甲' }]);
  const resaved = await saveModes(context, [
    { id: first.id, name: 'A2', prompt: '甲2' },
    { id: first.id, name: 'B', prompt: '乙' },
    { id: 'cm-aaaaaaaaaaaa', name: 'C', prompt: '丙' }
  ]);
  assert.equal(resaved[0].id, first.id);
  assert.equal(resaved[0].name, 'A2');
  assert.notEqual(resaved[1].id, first.id);
  assert.notEqual(resaved[2].id, 'cm-aaaaaaaaaaaa');
});

test('invalid modes are rejected and only admins can edit', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const bad = [
    undefined,
    Array.from({ length: 11 }, (_, i) => ({ name: `m${i}`, prompt: 'p' })),
    [{ name: '', prompt: 'p' }],
    [{ name: 'x'.repeat(13), prompt: 'p' }],
    [{ name: 'a', prompt: '   ' }],
    [{ name: 'a', prompt: 'p'.repeat(3001) }],
    [{ name: 'a', prompt: 'p' }, { name: 'a', prompt: 'q' }]
  ];
  for (const modes of bad) {
    await request(context.app).put(MODES_URL).send({ modes }).expect(400);
  }
  const user = createUserSession(context.db, { email: 'u@test.local' });
  await request(context.rawApp).get(MODES_URL).set('Cookie', user.cookie).expect(403);
  await request(context.rawApp).put(MODES_URL).set('Cookie', user.cookie)
    .send({ modes: [{ name: 'a', prompt: 'p' }] }).expect(403);
  const after = await request(context.app).get(MODES_URL).expect(200);
  assert.deepEqual(after.body.modes, []);
});
