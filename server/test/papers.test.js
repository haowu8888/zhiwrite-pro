import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp } from './helpers/test-app.js';
import { recoverInterruptedPapers } from '../src/features/papers/paper.repository.js';
import { buildOutlineMessages, buildSectionMessages, parseOutline } from '../src/features/papers/paper.prompts.js';

const PAPER_INPUT = Object.freeze({
  title: '数字经济对县域就业的影响研究',
  discipline: '经济学',
  paperType: 'thesis',
  targetChars: 3000,
  requirements: '侧重中西部县域'
});
const OUTLINE = Object.freeze({
  sections: [
    { heading: '一、引言', brief: '研究背景与意义', targetChars: 1000 },
    { heading: '二、理论基础', brief: '相关理论', targetChars: 1000 },
    { heading: '三、结论', brief: '结论与建议', targetChars: 1000 }
  ],
  searchKeywords: ['数字经济', '县域就业', 'digital economy']
});

/** 假 AI：大纲请求返回 JSON，正文请求返回 sectionChars 个字；failOn 指定第几次正文请求失败。 */
function fakeAi({ outline = OUTLINE, sectionChars = 600, failOn = new Set(), calls = [] } = {}) {
  let sectionCalls = 0;
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.messages);
    const isOutline = body.messages[0].content.includes('拟定章节大纲');
    if (!isOutline) {
      sectionCalls += 1;
      if (failOn.has(sectionCalls)) return { ok: false, status: 503, text: async () => '' };
    }
    const content = isOutline ? `\`\`\`json\n${JSON.stringify(outline)}\n\`\`\`` : '论'.repeat(sectionChars);
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) };
  };
}

async function setup(t, aiOptions = {}, points = 20) {
  const calls = [];
  const context = createTestApp({ aiFetch: fakeAi({ ...aiOptions, calls }) });
  t.after(() => context.db.close());
  if (points) {
    await request(context.app).post(`/api/admin/users/${context.user.id}/adjust-points`)
      .send({ points, reason: '测试' }).expect(200);
  }
  return { ...context, calls };
}

async function createOutlined(context) {
  const created = await request(context.app).post('/api/papers').send(PAPER_INPUT).expect(202);
  assert.equal(created.body.paper.status, 'outlining');
  await context.app.locals.waitForJobs();
  return created.body.paper.id;
}

async function startAndFinish(context, paperId) {
  const started = await request(context.app).post(`/api/papers/${paperId}/write`).expect(202);
  await context.app.locals.waitForJobs();
  return started;
}

function consumeLedger(db) {
  return db.prepare("SELECT points, note FROM point_ledger WHERE type = 'consume' ORDER BY id").all();
}

test('creating a paper generates an outline for free', async (t) => {
  const context = await setup(t);
  const paperId = await createOutlined(context);
  const detail = await request(context.app).get(`/api/papers/${paperId}`).expect(200);
  assert.equal(detail.body.paper.status, 'outline_ready');
  assert.deepEqual(detail.body.sections.map((section) => section.heading), ['一、引言', '二、理论基础', '三、结论']);
  assert.deepEqual(detail.body.paper.searchKeywords, OUTLINE.searchKeywords);
  assert.deepEqual(detail.body.estimate, { plannedChars: 3000, plannedPoints: 3, remainingPoints: 3 });
  assert.equal(consumeLedger(context.db).length, 0);
  const outlinePrompt = context.calls[0][0].content;
  assert.match(outlinePrompt, /不得编造任何具体文献/);
  assert.match(outlinePrompt, /不要包含“参考文献”/);
});

test('paper input is validated and must be affordable', async (t) => {
  const context = await setup(t, {}, 0);
  const cases = [
    [{ title: '太短' }, 'PAPER_TITLE_INVALID'],
    [{ paperType: 'novel' }, 'PAPER_TYPE_INVALID'],
    [{ targetChars: 2000 }, 'PAPER_CHARS_INVALID'],
    [{ targetChars: 15001 }, 'PAPER_CHARS_INVALID']
  ];
  for (const [patch, code] of cases) {
    const response = await request(context.app).post('/api/papers').send({ ...PAPER_INPUT, ...patch }).expect(400);
    assert.equal(response.body.code, code);
  }
  const poor = await request(context.app).post('/api/papers').send(PAPER_INPUT).expect(400);
  assert.equal(poor.body.code, 'INSUFFICIENT_POINTS');
  assert.match(poor.body.message, /预计需要 3 积分，当前余额 2 积分/);
});

test('writing charges by cumulative characters instead of rounding each section', async (t) => {
  const context = await setup(t);
  const paperId = await createOutlined(context);
  await startAndFinish(context, paperId);
  const detail = await request(context.app).get(`/api/papers/${paperId}`).expect(200);
  assert.equal(detail.body.paper.status, 'completed');
  assert.equal(detail.body.paper.writtenChars, 1800);
  assert.equal(detail.body.paper.chargedPoints, 2);
  assert.ok(detail.body.sections.every((section) => section.status === 'done' && section.content.length === 600));
  const ledger = consumeLedger(context.db);
  assert.deepEqual(ledger.map((row) => row.points), [-1, -1]);
  assert.match(ledger[0].note, /写论文《数字经济对县域就业的影响研究》第 1 章 600 字/);
  const sectionPrompt = context.calls[2];
  assert.match(sectionPrompt[0].content, /\[待补充文献\]/);
  assert.match(sectionPrompt[1].content, /上一章结尾/);
});

test('an AI failure pauses the paper and resuming continues from the failed section', async (t) => {
  const context = await setup(t, { failOn: new Set([2]) });
  const paperId = await createOutlined(context);
  await startAndFinish(context, paperId);
  let detail = (await request(context.app).get(`/api/papers/${paperId}`).expect(200)).body;
  assert.equal(detail.paper.status, 'paused');
  assert.match(detail.paper.errorMessage, /第 2 章生成失败：AI 上游服务异常/);
  assert.deepEqual(detail.sections.map((section) => section.status), ['done', 'pending', 'pending']);
  assert.equal(detail.paper.chargedPoints, 1);

  await startAndFinish(context, paperId);
  detail = (await request(context.app).get(`/api/papers/${paperId}`).expect(200)).body;
  assert.equal(detail.paper.status, 'completed');
  assert.equal(detail.paper.chargedPoints, 2);
});

test('running out of points mid-way pauses before calling the AI', async (t) => {
  const context = await setup(t, { sectionChars: 1500 }, 1);
  const paperId = await createOutlined(context);
  await startAndFinish(context, paperId);
  const detail = (await request(context.app).get(`/api/papers/${paperId}`).expect(200)).body;
  assert.equal(detail.paper.status, 'paused');
  assert.equal(detail.paper.errorMessage, '积分不足：写第 3 章预计还需 1 积分，联系管理员补充积分后点「继续生成」');
  assert.equal(detail.paper.chargedPoints, 3);
  assert.equal(context.calls.length, 1 + 2);
  const before = context.calls.length;
  const blocked = await request(context.app).post(`/api/papers/${paperId}/write`).expect(400);
  assert.equal(blocked.body.code, 'INSUFFICIENT_POINTS');
  assert.equal(context.calls.length, before);
});

test('outline edits are validated and locked once writing starts', async (t) => {
  const context = await setup(t);
  const paperId = await createOutlined(context);
  const bad = await request(context.app).put(`/api/papers/${paperId}/outline`)
    .send({ sections: [{ heading: '只有一章', brief: '', targetChars: 500 }] }).expect(400);
  assert.equal(bad.body.code, 'PAPER_OUTLINE_INVALID');
  const edited = await request(context.app).put(`/api/papers/${paperId}/outline`).send({ sections: [
    { heading: '一、绪论', brief: '新要点', targetChars: 800 },
    { heading: '二、实证分析', brief: '', targetChars: 1200 },
    { heading: '三、对策', brief: '', targetChars: 600 },
    { heading: '四、结语', brief: '', targetChars: 400 }
  ] }).expect(200);
  assert.equal(edited.body.sections.length, 4);
  assert.equal(edited.body.estimate.plannedChars, 3000);
  await startAndFinish(context, paperId);
  const locked = await request(context.app).put(`/api/papers/${paperId}/outline`)
    .send({ sections: edited.body.sections }).expect(409);
  assert.equal(locked.body.code, 'PAPER_STATE_INVALID');
});

test('an invalid outline fails clearly and can be regenerated', async (t) => {
  const context = await setup(t, { outline: { nothing: true } });
  const paperId = await createOutlined(context);
  const failed = (await request(context.app).get(`/api/papers/${paperId}`).expect(200)).body;
  assert.equal(failed.paper.status, 'failed');
  assert.match(failed.paper.errorMessage, /大纲格式不正确/);
  const regenerated = await request(context.app).post(`/api/papers/${paperId}/outline`).expect(202);
  assert.equal(regenerated.body.paper.status, 'outlining');
  await context.app.locals.waitForJobs();
});

test('only one paper can be generating per user and other users cannot see it', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const context = createTestApp({ aiFetch: async () => { await gate; throw new Error('stop'); } });
  t.after(() => context.db.close());
  await request(context.app).post(`/api/admin/users/${context.user.id}/adjust-points`).send({ points: 20, reason: 't' });
  const first = await request(context.app).post('/api/papers').send(PAPER_INPUT).expect(202);
  const busy = await request(context.app).post('/api/papers').send(PAPER_INPUT).expect(409);
  assert.equal(busy.body.code, 'PAPER_BUSY');
  await request(context.app).delete(`/api/papers/${first.body.paper.id}`).expect(409);
  const register = await request(context.rawApp).post('/api/auth/register')
    .send({ email: 'stranger@example.com', password: 'stranger-pass' }).expect(201);
  const cookie = register.headers['set-cookie'][0].split(';')[0];
  await request(context.rawApp).get(`/api/papers/${first.body.paper.id}`).set('Cookie', cookie).expect(404);
  const list = await request(context.rawApp).get('/api/papers').set('Cookie', cookie).expect(200);
  assert.deepEqual(list.body.papers, []);
  release();
  await context.app.locals.waitForJobs();
});

test('restart recovery fails outlines, pauses writing and resets in-flight sections', async (t) => {
  const context = await setup(t);
  const paperId = await createOutlined(context);
  context.db.prepare("UPDATE papers SET status = 'writing' WHERE id = ?").run(paperId);
  context.db.prepare("UPDATE paper_sections SET status = 'writing' WHERE position = 1").run();
  assert.equal(recoverInterruptedPapers(context.db), 1);
  const detail = (await request(context.app).get(`/api/papers/${paperId}`).expect(200)).body;
  assert.equal(detail.paper.status, 'paused');
  assert.equal(detail.sections[0].status, 'pending');
});

test('outline parsing scales section lengths and rejects malformed output', () => {
  const parsed = parseOutline(`好的：${JSON.stringify(OUTLINE)}`, 6000);
  assert.deepEqual(parsed.sections.map((section) => section.targetChars), [2000, 2000, 2000]);
  assert.throws(() => parseOutline('不是 JSON', 3000), /大纲格式不正确/);
  assert.throws(() => parseOutline(JSON.stringify({ sections: OUTLINE.sections.slice(0, 2) }), 3000), /大纲格式不正确/);
});

test('each paper type gets its own outline structure, chapter guidance and citation density', () => {
  const expectations = {
    course: { outline: /不设摘要、文献综述和研究方法章节/, writing: /课程论文的写作要求：\n1\. 围绕课程涉及的理论/, cites: /本章引用 1-3 处为宜/ },
    thesis: { outline: /摘要 → 引言（研究背景、意义、研究内容与方法）/, writing: /“摘要”一章只概括/, cites: /摘要和结论不引用/ },
    journal: { outline: /本文的边际贡献/, writing: /讨论部分把结果与已有文献对照/, cites: /引言和理论分析章节引用 4-8 处/ },
    review: { outline: /不按年份、不逐篇罗列/, writing: /不要一篇一篇复述摘要/, cites: /主题章节和述评章节引用 6-12 处/ }
  };
  const references = [{ position: 1, authors: ['张三'], year: 2024, title: '文献', abstract: '摘要' }];
  for (const [paperType, expected] of Object.entries(expectations)) {
    const paper = { ...PAPER_INPUT, paperType };
    assert.match(buildOutlineMessages(paper)[0].content, expected.outline);
    const system = buildSectionMessages({ paper, sections: OUTLINE.sections, index: 1, previousTail: '', references })[0].content;
    assert.match(system, expected.writing);
    assert.match(system, expected.cites);
    assert.match(system, /使用规范的学术书面语/);
    assert.doesNotMatch(system, /用一个很短的句子收住观点/);
  }
});
