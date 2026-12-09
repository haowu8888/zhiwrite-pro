import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp, TEST_USER_EMAIL } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 30000;
const XHS_PROMPT = '改写成小红书笔记口吻，句子短。';
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function openApp(t) {
  const prompts = [];
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({
    config: { appOrigin: baseUrl },
    aiFetch: async (_url, init) => {
      prompts.push(JSON.parse(init.body).messages[0].content);
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: '改好的笔记' } }] }) };
    }
  });
  context.db.prepare('UPDATE users SET points_balance = 5 WHERE email = ?').run(TEST_USER_EMAIL);
  server.on('request', context.app);
  const browserContext = await browser.newContext();
  t.after(async () => {
    await browserContext.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    context.db.close();
  });
  const page = await browserContext.newPage();
  await page.goto(baseUrl);
  return { page, prompts };
}

test('admin adds a custom mode and users can rewrite with it right away',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, prompts } = await openApp(t);
    await page.locator('#adminBtn').click();
    await page.locator('#adminTabModes').click();
    await expect(page.locator('#modesAdminState')).toHaveText('未添加');
    await page.locator('#modesAddBtn').click();
    await page.locator('#modesRows [data-field="name"]').fill('小红书');
    await page.locator('#modesRows [data-field="prompt"]').fill(XHS_PROMPT);
    await page.locator('#modesSaveBtn').click();
    await expect(page.locator('#modesAdminState')).toHaveText('1 个');

    await page.locator('#tabRewrite').click();
    await expect(page.locator('#rewriteMode optgroup[label="自定义"] option')).toHaveText(['小红书']);
    await page.locator('#rewriteMode').selectOption({ label: '小红书' });
    await page.locator('#inputText').fill('今天去了一家咖啡店。');
    await page.locator('#startBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('改好的笔记');
    assert.match(prompts.at(-1), /改写要求：\n改写成小红书笔记口吻/);

    await page.locator('#adminBtn').click();
    await page.locator('#modesRows [data-action="remove-mode"]').click();
    await page.locator('#modesSaveBtn').click();
    await expect(page.locator('#modesAdminState')).toHaveText('未添加');
    await expect(page.locator('#rewriteMode optgroup')).toHaveCount(0);
    await expect(page.locator('#rewriteMode')).toHaveValue('academic');
  });
