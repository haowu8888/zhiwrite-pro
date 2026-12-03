import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import request from 'supertest';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 40000;
const sse = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const work = (id, title, author, year) => ({
  id: `https://openalex.org/W${id}`, display_name: title, publication_year: year,
  authorships: [{ author: { display_name: author } }], primary_location: { source: { display_name: '经济研究' } },
  biblio: {}, doi: `10.1000/${id}`, type: 'article', language: 'zh', abstract_inverted_index: { 摘要: [0], 内容: [1] }
});
const WORKS = [work(1, '数字经济与就业结构', '张三', 2024), work(2, '县域电商发展研究', '李四', 2023), work(3, '无关的文献', '王五', 2020)];
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

function aiWith(gate) {
  let sections = 0;
  const outline = { sections: ['一、引言', '二、分析', '三、结论'].map((heading) => ({ heading, brief: '要点', targetChars: 1000 })), searchKeywords: ['数字经济'] };
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.messages[0].content.includes('拟定章节大纲')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(outline) } }] }) };
    }
    sections += 1;
    const current = sections;
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode(sse(`第${current}章前半，县域电商带动就业[2]。`)));
        if (current === 1) await gate;
        controller.enqueue(encoder.encode(sse('后半部分讨论就业结构[1]。')));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
}

test('real references are chosen on the outline page, chapters stream in, and the bibliography is renumbered',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const context = createTestApp({
      config: { appOrigin: baseUrl },
      aiFetch: aiWith(gate),
      scholarFetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ results: WORKS }) })
    });
    server.on('request', context.app);
    await request(context.app).post(`/api/admin/users/${context.user.id}/adjust-points`).send({ points: 30, reason: 't' });
    const browserContext = await browser.newContext();
    t.after(async () => {
      release();
      await browserContext.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      context.db.close();
    });
    const page = await browserContext.newPage();
    await page.goto(`${baseUrl}/#paper`);
    await page.locator('#paperTitle').fill('数字经济对县域就业的影响研究');
    await page.locator('#paperDiscipline').fill('经济学');
    await page.locator('#paperChars').fill('3000');
    await page.locator('#paperCreateBtn').click();

    await expect(page.locator('.ref-item')).toHaveCount(3);
    await expect(page.locator('.ref-item').first()).toContainText('[1] 张三. 数字经济与就业结构[J]. 经济研究, 2024. DOI: 10.1000/1.');
    await page.locator('.ref-item', { hasText: '无关的文献' }).locator('[data-action="remove-reference"]').click();
    await expect(page.locator('.ref-item')).toHaveCount(2);

    await page.locator('[data-action="start"]').click();
    await expect(page.locator('.doc-section.doc-writing')).toContainText('第1章前半，县域电商带动就业[2]。');
    await expect(page.locator('.doc-references')).toContainText('候选参考文献');
    release();
    await expect(page.locator('.paper-head .paper-status')).toHaveText('已完成', { timeout: 15000 });
    await expect(page.locator('.doc-section').first()).toContainText('县域电商带动就业[1]。后半部分讨论就业结构[2]。');
    const lines = await page.locator('.doc-references .ref-line').allTextContents();
    assert.deepEqual(lines, [
      '[1] 李四. 县域电商发展研究[J]. 经济研究, 2023. DOI: 10.1000/2.',
      '[2] 张三. 数字经济与就业结构[J]. 经济研究, 2024. DOI: 10.1000/1.'
    ]);
    await expect(page.locator('.ref-missing')).toHaveCount(0);
  });
