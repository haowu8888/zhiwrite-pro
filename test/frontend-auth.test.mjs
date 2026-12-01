import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 30000;
const EMAIL = 'carol@example.com';
const PASSWORD = 'carol-password';
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function createAnonymousHarness(t) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({ config: { appOrigin: baseUrl }, seedUser: false });
  server.on('request', context.rawApp);
  const browserContext = await browser.newContext();
  t.after(async () => {
    await browserContext.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    context.db.close();
  });
  return { ...context, page: await browserContext.newPage(), baseUrl };
}

async function fillCredentials(page) {
  await page.locator('#authEmail').fill(EMAIL);
  await page.locator('#authPassword').fill(PASSWORD);
}

test('visitors register, log out and log back in from the page',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, baseUrl, db } = await createAnonymousHarness(t);
    await page.goto(baseUrl);
    await expect(page.locator('#statusLine')).toHaveText('请先登录或注册账号。');
    await expect(page.locator('#userEmail')).toHaveText('未登录');
    await expect(page.locator('#adminBtn')).toBeHidden();

    await page.locator('#startBtn').click();
    await expect(page.locator('#authDialog')).toBeVisible();
    await fillCredentials(page);
    await page.locator('#registerSubmitBtn').click();
    await expect(page.locator('#statusLine')).toHaveText('注册成功，你是第一个账号，已设为管理员。已赠送 2 积分。');
    await expect(page.locator('#userEmail')).toHaveText(EMAIL);
    await expect(page.locator('#pointsBalance')).toHaveText('2 积分');
    await expect(page.locator('#logoutBtn')).toBeVisible();
    await expect(page.locator('#adminBtn')).toBeVisible();

    await page.locator('#logoutBtn').click();
    await expect(page.locator('#userEmail')).toHaveText('未登录');
    await page.reload();
    await expect(page.locator('#statusLine')).toHaveText('请先登录或注册账号。');

    await page.locator('#loginBtn').click();
    await fillCredentials(page);
    await page.locator('#loginSubmitBtn').click();
    await expect(page.locator('#statusLine')).toHaveText(`已登录 ${EMAIL}，可以开始处理文本。`);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM sessions').get().total, 1);
  });

test('a revoked session sends the page back to the logged-out state',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, baseUrl, db } = await createAnonymousHarness(t);
    await page.goto(baseUrl);
    await page.locator('#loginBtn').click();
    await fillCredentials(page);
    await page.locator('#registerSubmitBtn').click();
    await expect(page.locator('#userEmail')).toHaveText(EMAIL);

    db.exec('DELETE FROM sessions');
    await page.locator('#historyBtn').click();
    await expect(page.locator('#userEmail')).toHaveText('未登录');
  });
