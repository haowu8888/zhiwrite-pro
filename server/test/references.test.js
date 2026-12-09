import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp } from './helpers/test-app.js';
import { createOpenAlexClient, rebuildAbstract } from '../src/features/references/openalex.client.js';
import { formatReference } from '../src/features/references/gbt7714.js';
import { renumberCitations } from '../src/features/references/citations.js';

const WORKS = [
  {
    id: 'https://openalex.org/W1', display_name: '数字经济背景下灵活就业者保障研究', publication_year: 2025,
    authorships: [{ author: { display_name: '张三' } }, { author: { display_name: '李四' } }],
    primary_location: { source: { display_name: '经济研究' } }, biblio: { volume: '12', issue: '3', first_page: '45', last_page: '52' },
    doi: 'https://doi.org/10.1234/abc', type: 'article', language: 'zh',
    abstract_inverted_index: { 本文: [0], 研究: [1], 灵活就业: [2] }
  },
  {
    id: 'https://openalex.org/W2', display_name: 'Digital economy and rural employment', publication_year: 2023,
    authorships: ['Wei Zhang', 'Mary Ann Smith', 'Li Wang', 'John Doe'].map((name) => ({ author: { display_name: name } })),
    primary_location: { source: { display_name: 'China Economic Review' } }, biblio: {},
    doi: null, type: 'article', language: 'en', abstract_inverted_index: { We: [0], study: [1], employment: [2] }
  },
  { id: 'https://openalex.org/W3', display_name: '没有摘要的文献', publication_year: 2024, authorships: [], abstract_inverted_index: null }
];

function openAlex({ status = 200, works = WORKS, calls = [] } = {}) {
  return async (url) => {
    calls.push(new URL(url));
    return { ok: status < 400, status, text: async () => JSON.stringify({ results: works }) };
  };
}

test('OpenAlex client asks for works with abstracts and normalizes them', async () => {
  const calls = [];
  const search = createOpenAlexClient(openAlex({ calls }));
  const works = await search({ query: '数字经济', apiKey: 'oa-key', perPage: 8 });
  assert.equal(calls[0].searchParams.get('search'), '数字经济');
  assert.equal(calls[0].searchParams.get('filter'), 'has_abstract:true');
  assert.equal(calls[0].searchParams.get('per-page'), '8');
  assert.equal(calls[0].searchParams.get('api_key'), 'oa-key');
  assert.equal(works.length, 2);
  assert.deepEqual(works[0], {
    sourceId: 'https://openalex.org/W1', title: '数字经济背景下灵活就业者保障研究', authors: ['张三', '李四'],
    year: 2025, venue: '经济研究', volume: '12', issue: '3', pages: '45-52', doi: '10.1234/abc',
    workType: 'article', language: 'zh', abstract: '本文研究灵活就业'
  });
  await search({ query: 'x', apiKey: '', perPage: 1 });
  assert.equal(calls[1].searchParams.has('api_key'), false);
});

test('OpenAlex quota and network failures explain what to do', async () => {
  await assert.rejects(createOpenAlexClient(openAlex({ status: 429 }))({ query: 'x', apiKey: '', perPage: 1 }), /免 Key 额度已用完/);
  await assert.rejects(createOpenAlexClient(openAlex({ status: 429 }))({ query: 'x', apiKey: 'k', perPage: 1 }), /今日检索额度已用完/);
  const cause = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
  const offline = createOpenAlexClient(async () => { throw new TypeError('fetch failed', { cause }); });
  await assert.rejects(offline({ query: 'x', apiKey: '', perPage: 1 }), /连不上 OpenAlex 文献库（ECONNRESET）/);
});

test('abstracts are rebuilt from the inverted index without spaces between Chinese words', () => {
  assert.equal(rebuildAbstract({ 数字: [0], 经济: [1], '，': [2], AI: [3], model: [4] }), '数字经济，AI model');
  assert.equal(rebuildAbstract(null), '');
});

test('references follow GB/T 7714 for Chinese and English works', () => {
  const chinese = {
    title: '数字经济背景下灵活就业者保障研究', authors: ['张三', '李四', '王五', '赵六'], year: 2025, venue: '经济研究',
    volume: '12', issue: '3', pages: '45-52', doi: '10.1234/abc', workType: 'article'
  };
  assert.equal(formatReference(chinese, 1), '[1] 张三, 李四, 王五, 等. 数字经济背景下灵活就业者保障研究[J]. 经济研究, 2025, 12(3): 45-52. DOI: 10.1234/abc.');
  const english = {
    title: 'Digital economy and rural employment', authors: ['Wei Zhang', 'Mary Ann Smith'], year: 2023,
    venue: 'China Economic Review', volume: null, issue: null, pages: null, doi: null, workType: 'book'
  };
  assert.equal(formatReference(english, 2), '[2] ZHANG W, SMITH M A. Digital economy and rural employment[M]. China Economic Review, 2023.');
});

test('citations are renumbered by first appearance, merged into ranges, and unknown numbers flagged', () => {
  const { contents, order } = renumberCitations([
    '甲观点[3]。乙观点[1,3]。',
    '丙观点[2-4]。丁观点[9]。戊观点[待补充文献]。'
  ], 4);
  assert.deepEqual(order, [3, 1, 2, 4]);
  // GB/T 7714：连续两个编号用逗号，三个及以上用连字符。
  assert.equal(renumberCitations(['[1][2,3,4]'], 4).contents[0], '[1][2-4]');
  assert.deepEqual(contents, ['甲观点[1]。乙观点[1,2]。', '丙观点[1,3,4]。丁观点[待补充文献]。戊观点[待补充文献]。']);
});

/** 假 AI：大纲 → 固定大纲；正文 → 每章引用 [2] 再 [1]。 */
function citingAi(prompts) {
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    prompts.push(body.messages);
    const outline = { sections: ['一、引言', '二、分析', '三、结论'].map((heading) => ({ heading, brief: '要点', targetChars: 1000 })), searchKeywords: ['数字经济'] };
    const content = body.messages[0].content.includes('拟定章节大纲') ? JSON.stringify(outline) : `${'论述'.repeat(200)}[2]。${'分析'.repeat(100)}[1]。`;
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) };
  };
}

async function paperWithReferences(t, scholarFetch) {
  const prompts = [];
  const context = createTestApp({ aiFetch: citingAi(prompts), scholarFetch });
  t.after(() => context.db.close());
  await request(context.app).post(`/api/admin/users/${context.user.id}/adjust-points`).send({ points: 20, reason: 't' });
  const created = await request(context.app).post('/api/papers').send({
    title: '数字经济对县域就业的影响研究', discipline: '经济学', paperType: 'thesis', targetChars: 3000
  }).expect(202);
  await context.app.locals.waitForJobs();
  return { ...context, prompts, paperId: created.body.paper.id };
}

test('real references are attached to the outline and constrain the chapter prompts', async (t) => {
  const context = await paperWithReferences(t, openAlex());
  const outline = (await request(context.app).get(`/api/papers/${context.paperId}`).expect(200)).body;
  assert.equal(outline.paper.status, 'outline_ready');
  assert.deepEqual(outline.references.items.map((item) => item.position), [1, 2]);
  assert.match(outline.references.items[0].formatted, /^\[1\] 张三, 李四\. 数字经济背景下灵活就业者保障研究\[J\]/);
  assert.equal(outline.references.error, null);

  await request(context.app).post(`/api/papers/${context.paperId}/write`).expect(202);
  await context.app.locals.waitForJobs();
  const sectionPrompt = context.prompts.at(-1);
  assert.match(sectionPrompt[0].content, /只能引用用户消息里列出的 2 篇真实文献/);
  assert.match(sectionPrompt[0].content, /本科毕业论文的写作要求：/);
  assert.match(sectionPrompt[0].content, /文献综述和理论章节引用 4-8 处/);
  assert.match(sectionPrompt[0].content, /不要机械地用“首先、其次/);
  assert.match(sectionPrompt[1].content, /\[1\] 张三、李四（2025）《数字经济背景下灵活就业者保障研究》 摘要：本文研究灵活就业/);

  const done = (await request(context.app).get(`/api/papers/${context.paperId}`).expect(200)).body;
  assert.equal(done.paper.status, 'completed');
  assert.ok(done.sections.every((section) => section.content.includes('[1]。') && section.content.endsWith('[2]。')));
  assert.equal(done.references.final.length, 2);
  assert.match(done.references.final[0], /^\[1\] ZHANG W, SMITH M A, WANG L, et al\. Digital economy/);
  assert.match(done.references.final[1], /^\[2\] 张三, 李四\./);
});

test('references can be removed or searched again before writing, and failures do not block the outline', async (t) => {
  let fail = true;
  const flaky = async (url) => (fail
    ? { ok: false, status: 429, text: async () => '' }
    : openAlex()(url));
  const context = await paperWithReferences(t, flaky);
  let detail = (await request(context.app).get(`/api/papers/${context.paperId}`).expect(200)).body;
  assert.equal(detail.paper.status, 'outline_ready');
  assert.match(detail.references.error, /文献检索失败：OpenAlex 免 Key 额度已用完/);
  assert.equal(detail.references.items.length, 0);

  fail = false;
  detail = (await request(context.app).post(`/api/papers/${context.paperId}/references`).expect(200)).body;
  assert.equal(detail.references.items.length, 2);
  assert.equal(detail.references.error, null);
  const firstId = detail.references.items[0].id;
  detail = (await request(context.app).delete(`/api/papers/${context.paperId}/references/${firstId}`).expect(200)).body;
  assert.deepEqual(detail.references.items.map((item) => [item.position, item.formatted.slice(0, 12)]), [[1, '[1] ZHANG W,']]);
  await request(context.app).delete(`/api/papers/${context.paperId}/references/${firstId}`).expect(409);
});

test('admin can save, test and remove the optional OpenAlex key', async (t) => {
  const calls = [];
  const context = createTestApp({ scholarFetch: openAlex({ calls }) });
  t.after(() => context.db.close());
  assert.deepEqual((await request(context.app).get('/api/admin/scholar-settings').expect(200)).body.settings, { hasKey: false });
  const tested = await request(context.app).post('/api/admin/scholar-settings/test').send({ apiKey: 'oa-test-key-1234' }).expect(200);
  assert.equal(tested.body.sample, '数字经济背景下灵活就业者保障研究');
  assert.equal(calls[0].searchParams.get('api_key'), 'oa-test-key-1234');
  const saved = await request(context.app).put('/api/admin/scholar-settings').send({ apiKey: 'oa-test-key-1234' }).expect(200);
  assert.deepEqual(saved.body.settings.apiKeyHint, 'oa-…1234');
  const cleared = await request(context.app).delete('/api/admin/scholar-settings').expect(200);
  assert.deepEqual(cleared.body.settings, { hasKey: false });
  const register = await request(context.rawApp).post('/api/auth/register')
    .send({ email: 'lit@example.com', password: 'lit-password' }).expect(201);
  const cookie = register.headers['set-cookie'][0].split(';')[0];
  await request(context.rawApp).get('/api/admin/scholar-settings').set('Cookie', cookie).expect(403);
});

test('Chinese author names from OpenAlex are put back in Chinese order and split when merged', async () => {
  const { normalizeAuthor } = await import('../src/features/references/openalex.client.js');
  assert.deepEqual(normalizeAuthor('静 张'), ['张静']);
  assert.deepEqual(normalizeAuthor('建华 朱'), ['朱建华']);
  assert.deepEqual(normalizeAuthor('周英平 李梅丽，钱浩然，陶从知'), ['周英平', '李梅丽', '钱浩然', '陶从知']);
  assert.deepEqual(normalizeAuthor('李琳琳'), ['李琳琳']);
  assert.deepEqual(normalizeAuthor('Wei Zhang'), ['Wei Zhang']);
  assert.deepEqual(normalizeAuthor(''), []);
});

test('the reference finder searches as many queries and keeps as many works as the paper type allows', async (t) => {
  const { createReferenceFinder } = await import('../src/features/references/references.service.js');
  const context = createTestApp({});
  t.after(() => context.db.close());
  const paperId = Number(context.db.prepare(`
    INSERT INTO papers (user_id, title, discipline, paper_type, target_chars, requirements, status)
    VALUES (?, '综述题目', '经济学', 'review', 3000, '', 'outline_ready')
  `).run(context.user.id).lastInsertRowid);
  const queries = [];
  const searchWorks = async ({ query, perPage }) => {
    queries.push(query);
    return Array.from({ length: perPage }, (_, index) => ({
      sourceId: `${query}-${index}`, title: `${query} 文献 ${index}`, authors: ['张三'], year: 2024,
      venue: '期刊', volume: '', issue: '', pages: '', doi: '', abstract: '摘要', workType: 'article', language: 'zh'
    }));
  };
  const find = createReferenceFinder({ db: context.db, searchWorks, scholarSettings: { apiKey: () => '' } });
  const keywords = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7'];
  assert.equal(await find({ paperId, title: '综述题目', keywords, limits: { maxReferences: 30, maxQueries: 6 } }), 30);
  assert.deepEqual(queries, ['综述题目', 'k1', 'k2', 'k3', 'k4', 'k5']);
});
