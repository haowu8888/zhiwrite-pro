import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp, TEST_USER_EMAIL } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 30000;
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

// 按提示词里的版本侧重返回不同结果；再次改稿时把上一版和修改要求拼进结果，便于断言。
function versionAwareAi(bodies) {
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const system = body.messages[0].content;
    const content = body.messages.length > 2
      ? `${body.messages[2].content}+${body.messages[3].content}`
      : ['重新论述', '句式重组'].find((label) => system.includes(`本版侧重：${label}`)) || '综合';
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) };
  };
}

async function openRewritePage(t, aiFetch) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({ config: { appOrigin: baseUrl }, aiFetch });
  context.db.prepare('UPDATE users SET points_balance = 10 WHERE email = ?').run(TEST_USER_EMAIL);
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
  await expect(page.locator('#statusLine')).toHaveText(`已登录 ${TEST_USER_EMAIL}，可以开始处理文本。`);
  return page;
}

test('several versions can be generated, compared and refined by a new request',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const bodies = [];
    const page = await openRewritePage(t, versionAwareAi(bodies));
    await expect(page.locator('#refineForm')).toBeHidden();
    await page.locator('#inputText').fill('需要降重的原文');
    await page.locator('#rewriteVersions').selectOption('3');
    await expect(page.locator('#estimateBadge')).toHaveText('预计扣 3 积分');
    await page.locator('#startBtn').click();

    const tabs = page.locator('#versionTabs button');
    await expect(tabs).toHaveText(['版本1 综合改写', '版本2 重新论述', '版本3 句式重组']);
    await expect(page.locator('#statusLine')).toHaveText('3 个版本已生成，共扣 3 积分，点上方标签切换查看。');
    await expect(page.locator('#outputText')).toHaveValue('综合');
    await expect(page.locator('#pointsBalance')).toHaveText('7 积分');

    await tabs.nth(1).click();
    await expect(page.locator('#outputText')).toHaveValue('重新论述');
    await expect(tabs.nth(1)).toHaveAttribute('aria-pressed', 'true');

    await page.locator('#refineInput').fill('术语别动');
    await page.locator('#refineBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('重新论述+修改要求：术语别动');
    await expect(page.locator('#statusLine')).toHaveText('已按要求改好，扣 1 积分。');
    await expect(tabs.nth(1)).toHaveText('版本2 重新论述 · 已改 1 次');
    await expect(page.locator('#refineInput')).toHaveValue('');
    assert.equal(bodies.at(-1).messages[1].content, '需要降重的原文');

    await page.locator('#viewSourceBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('需要降重的原文');
    await tabs.nth(0).click();
    await page.locator('#viewResultBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('综合');
  });

test('a failed refine keeps the version it started from',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const bodies = [];
    const working = versionAwareAi(bodies);
    const page = await openRewritePage(t, async (url, init) => (JSON.parse(init.body).messages.length > 2
      ? { ok: false, status: 503, text: async () => '' }
      : working(url, init)));
    await page.locator('#inputText').fill('原文');
    await page.locator('#startBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('综合');
    await expect(page.locator('#versionTabs')).toBeHidden();

    await page.locator('#refineInput').fill('再正式一点');
    await page.locator('#refineBtn').click();
    await expect(page.locator('#toastRegion .toast-error')).toContainText('AI 上游服务异常');
    await expect(page.locator('#outputText')).toHaveValue('综合');
    await expect(page.locator('#refineInput')).toHaveValue('再正式一点');
    await expect(page.locator('#refineBtn')).toBeEnabled();
  });
