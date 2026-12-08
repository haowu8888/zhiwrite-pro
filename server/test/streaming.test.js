import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_AI_SETTINGS } from './helpers/test-app.js';
import { createChatClient } from '../src/features/process/ai.client.js';
import { readChatStream } from '../src/features/process/ai-stream.js';
import { buildSystemPrompt, REWRITE_TEMPERATURE } from '../src/features/process/rewrite.prompts.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sse = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

function streamingResponse(chunks, { delayMs = 5, gate } = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      for (const [index, chunk] of chunks.entries()) {
        if (index === 1 && gate) await gate;
        await sleep(delayMs);
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    }
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

async function* bytes(parts) {
  const encoder = new TextEncoder();
  for (const part of parts) yield encoder.encode(part);
}

test('stream reader handles chunks split mid-line and mid-character, skipping reasoning', async () => {
  const reasoning = `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '思考中' } }] })}\n\n`;
  const full = `${reasoning}${sse('改写')}${sse('结果')}data: [DONE]\n\n${sse('不应出现')}`;
  const encoded = new TextEncoder().encode(full);
  const pieces = [encoded.slice(0, 7), encoded.slice(7, 61), encoded.slice(61)];
  const deltas = [];
  async function* raw() { for (const piece of pieces) yield piece; }
  const text = await readChatStream(raw(), (delta) => deltas.push(delta));
  assert.equal(text, '改写结果');
  assert.deepEqual(deltas, ['改写', '结果']);
});

test('stream reader surfaces upstream error events', async () => {
  const error = `data: ${JSON.stringify({ error: { message: 'quota exceeded' } })}\n\n`;
  await assert.rejects(readChatStream(bytes([sse('部分'), error]), () => {}), /AI 接口报错：quota exceeded/);
  await assert.rejects(readChatStream(bytes(['data: {broken\n\n']), () => {}), /流式返回的数据格式不正确/);
});

test('chat client requests streaming only when asked and accepts plain JSON replies', async () => {
  const bodies = [];
  const deltas = [];
  const streaming = createChatClient(async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return streamingResponse([sse('甲'), sse('乙'), 'data: [DONE]\n\n']);
  });
  assert.equal(await streaming(TEST_AI_SETTINGS, [], { temperature: 0.8, onDelta: (d) => deltas.push(d) }), '甲乙');
  assert.equal(bodies[0].stream, true);
  assert.equal(bodies[0].temperature, 0.8);
  assert.deepEqual(deltas, ['甲', '乙']);

  const plain = createChatClient(async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: '整段' } }] }) };
  });
  const plainDeltas = [];
  assert.equal(await plain(TEST_AI_SETTINGS, [], { onDelta: (d) => plainDeltas.push(d) }), '整段');
  assert.deepEqual(plainDeltas, ['整段']);
  assert.equal(await plain(TEST_AI_SETTINGS, []), '整段');
  assert.equal('stream' in bodies.at(-1), false);
  assert.equal(bodies.at(-1).temperature, 0.5);

  const empty = createChatClient(async () => streamingResponse(['data: [DONE]\n\n']));
  await assert.rejects(empty(TEST_AI_SETTINGS, [], { onDelta: () => {} }), /AI 返回格式不正确或内容为空/);
});

test('the stream endpoint pushes the partial output, each delta and the final job', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const bodies = [];
  const context = createTestApp({
    aiFetch: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return streamingResponse([sse('第一段'), sse('第二段'), 'data: [DONE]\n\n'], { gate });
    }
  });
  t.after(() => context.db.close());
  const created = await request(context.app).post('/api/process/jobs').send({ text: '原文内容' }).expect(202);
  await sleep(30);
  const streamed = request(context.app).get(`/api/process/jobs/${created.body.jobs[0].id}/stream`).buffer(true)
    .parse((res, callback) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => callback(null, raw));
    });
  setTimeout(release, 30);
  const response = await streamed;
  assert.match(response.headers['content-type'], /text\/event-stream/);
  const events = response.body.trim().split('\n\n').map((block) => {
    const [eventLine, dataLine] = block.split('\n');
    return { event: eventLine.slice('event: '.length), data: JSON.parse(dataLine.slice('data: '.length)) };
  });
  assert.deepEqual(events[0], { event: 'snapshot', data: { text: '第一段' } });
  assert.deepEqual(events[1], { event: 'delta', data: { text: '第二段' } });
  assert.equal(events.at(-1).event, 'done');
  assert.equal(events.at(-1).data.job.status, 'succeeded');
  assert.equal(events.at(-1).data.job.output, '第一段第二段');
  assert.equal(bodies[0].stream, true);
  assert.equal(bodies[0].temperature, REWRITE_TEMPERATURE);
  const ledger = context.db.prepare("SELECT COUNT(*) AS total FROM point_ledger WHERE type = 'consume'").get();
  assert.equal(ledger.total, 1);
});

test('the stream endpoint returns the final job at once and hides other users jobs', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const created = await request(context.app).post('/api/process/jobs').send({ text: '原文' }).expect(202);
  await context.app.locals.waitForJobs();
  const response = await request(context.app).get(`/api/process/jobs/${created.body.jobs[0].id}/stream`).expect(200);
  assert.match(response.text, /^event: done\ndata: .*"status":"succeeded"/);
  const register = await request(context.rawApp).post('/api/auth/register')
    .send({ email: 'peeker@example.com', password: 'peeker-pass' }).expect(201);
  const cookie = register.headers['set-cookie'][0].split(';')[0];
  await request(context.rawApp).get(`/api/process/jobs/${created.body.jobs[0].id}/stream`).set('Cookie', cookie).expect(404);
});

test('the business rewrite prompt targets formulaic machine-like writing patterns', () => {
  const prompt = buildSystemPrompt({ mode: 'business', tone: 'formal', length: 'keep', protect: '' });
  assert.match(prompt, /句子长短要有明显变化/);
  assert.match(prompt, /首先、其次、再次、最后、此外/);
  assert.match(prompt, /具有重要意义/);
  assert.match(prompt, /不得新增原文没有的观点、事实或数据/);
  assert.match(prompt, /改写示例/);
});

test('the paper stream pushes chapter progress live and ends when writing finishes', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let sectionCalls = 0;
  const outline = { sections: ['一、引言', '二、分析', '三、结论'].map((heading) => ({ heading, brief: '要点', targetChars: 1000 })), searchKeywords: [] };
  const context = createTestApp({
    aiFetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.messages[0].content.includes('拟定章节大纲')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(outline) } }] }) };
      }
      sectionCalls += 1;
      assert.equal(body.stream, true);
      assert.equal(body.temperature, 0.8);
      const chunks = [sse(`第${sectionCalls}章开头。`), sse('后半段。'), 'data: [DONE]\n\n'];
      return streamingResponse(chunks, { gate: sectionCalls === 1 ? gate : undefined });
    }
  });
  t.after(() => context.db.close());
  await request(context.app).post(`/api/admin/users/${context.user.id}/adjust-points`).send({ points: 20, reason: 't' });
  const created = await request(context.app).post('/api/papers').send({
    title: '数字经济对县域就业的影响研究', discipline: '经济学', paperType: 'thesis', targetChars: 3000
  }).expect(202);
  await context.app.locals.waitForJobs();
  const paperId = created.body.paper.id;
  await request(context.app).post(`/api/papers/${paperId}/write`).expect(202);
  await sleep(30);
  const streamed = request(context.app).get(`/api/papers/${paperId}/stream`).buffer(true)
    .parse((res, callback) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => callback(null, raw));
    });
  setTimeout(release, 30);
  const response = await streamed;
  const events = response.body.trim().split('\n\n').map((block) => {
    const [eventLine, dataLine] = block.split('\n');
    return { event: eventLine.slice('event: '.length), data: JSON.parse(dataLine.slice('data: '.length)) };
  });
  const sections = context.db.prepare('SELECT id, content FROM paper_sections ORDER BY position').all();
  assert.deepEqual(events[0], { event: 'snapshot', data: { sectionId: sections[0].id, text: '第1章开头。' } });
  assert.deepEqual(events[1], { event: 'delta', data: { sectionId: sections[0].id, text: '后半段。' } });
  assert.deepEqual(events[2], { event: 'section-done', data: { sectionId: sections[0].id } });
  assert.deepEqual(events[3], { event: 'section', data: { sectionId: sections[1].id } });
  assert.equal(events.at(-1).event, 'end');
  assert.equal(events.filter((item) => item.event === 'section-done').length, 3);
  assert.equal(sections[2].content, '第3章开头。后半段。');
  await request(context.app).get(`/api/papers/${paperId}/stream`).expect(200).expect(/^event: end/);
});
