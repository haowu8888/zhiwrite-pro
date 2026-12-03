import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp, TEST_USER_EMAIL } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 30000;
const sse = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

function gatedStream(gate, requests) {
  return async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode(sse('第一段改写内容。')));
        await gate;
        controller.enqueue(encoder.encode(sse('第二段改写内容。')));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
}

test('the rewrite result appears piece by piece while the AI is still writing',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const requests = [];
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const context = createTestApp({ config: { appOrigin: baseUrl }, aiFetch: gatedStream(gate, requests) });
    server.on('request', context.app);
    const browserContext = await browser.newContext();
    t.after(async () => {
      release();
      await browserContext.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      context.db.close();
    });
    const page = await browserContext.newPage();
    await page.goto(baseUrl);
    await expect(page.locator('#statusLine')).toHaveText(`已登录 ${TEST_USER_EMAIL}，可以开始处理文本。`);
    await page.locator('#inputText').fill('需要改写的原文');
    await page.locator('#startBtn').click();

    await expect(page.locator('#outputText')).toHaveValue('第一段改写内容。');
    await expect(page.locator('#statusLine')).toHaveText('正在生成，已输出 8 字…');
    await expect(page.locator('#startBtn')).toBeDisabled();
    assert.equal(requests[0].stream, true);

    release();
    await expect(page.locator('#outputText')).toHaveValue('第一段改写内容。第二段改写内容。');
    await expect(page.locator('#statusLine')).toHaveText('处理完成，已扣 1 积分。');
    await expect(page.locator('#startBtn')).toBeEnabled();
  });
