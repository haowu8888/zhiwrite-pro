import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import request from 'supertest';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp, TEST_USER_EMAIL } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 30000;
const PASS_URL = 'https://pass.test';
const PASS_CONFIG = Object.freeze({ url: PASS_URL, clientId: 'zhiwrite', clientSecret: 's3cret' });
const PASS_USER_ID = 100;
const INITIAL_POINTS = 2;
const PASS_TOPPED_UP_POINTS = 30;
let browser;

before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

// 假的 Haowu 通行证：只回答查余额，余额取 wallet.balance
function fakePassFetch(wallet) {
  return async (url, init) => {
    const { pathname } = new URL(url);
    if (init.method === 'GET' && pathname === `/api/apps/v1/users/${PASS_USER_ID}`) {
      return Response.json({ user: {}, balance: wallet.balance });
    }
    return Response.json({ error: { code: 'NOT_FOUND', message: pathname } }, { status: 404 });
  };
}

async function createHarness(t, { passWallet } = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({
    config: { appOrigin: baseUrl, ...(passWallet ? { pass: PASS_CONFIG } : {}) },
    passFetch: passWallet ? fakePassFetch(passWallet) : undefined,
    aiFetch: async (_url, options) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: {
        content: `${JSON.parse(options.body).messages.at(-1).content} 改写`
      } }] })
    })
  });
  if (passWallet) {
    context.db.prepare('UPDATE users SET pass_user_id = ? WHERE id = ?').run(PASS_USER_ID, context.user.id);
  }
  server.on('request', context.app);
  const browserContext = await browser.newContext();
  await browserContext.addInitScript(() => {
    window.__openedUrls = [];
    window.open = (...args) => {
      window.__openedUrls.push(args.map(String));
      return null;
    };
  });
  t.after(async () => {
    await browserContext.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    context.db.close();
  });
  const page = await browserContext.newPage();
  await request(context.app).get('/api/me').expect(200);
  return { ...context, page, baseUrl };
}

async function openPage({ page, baseUrl }) {
  await page.goto(baseUrl);
  await expect(page.locator('#statusLine')).toHaveText(`已登录 ${TEST_USER_EMAIL}，可以开始处理文本。`);
}

test('history retry restores server source and rewrite options after another job',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t);
    const { page, app } = context;
    const me = await request(app).get('/api/me').expect(200);
    await request(app).post(`/api/admin/users/${me.body.user.id}/adjust-points`)
      .send({ points: 10, reason: '浏览器回归测试' }).expect(200);
    const source = '历史 原文';
    const oldJob = await request(app).post('/api/process').send({
      text: source, protect: 'Vue', mode: 'business', tone: 'natural', length: 'longer'
    }).expect(200);
    assert.equal(oldJob.body.output, `${source} 改写`);
    await openPage(context);
    await page.locator('#inputText').fill('先前 另一篇原文');
    await page.locator('#startBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('先前 另一篇原文 改写');
    await page.locator('#historyBtn').click();
    await page.locator('#processHistory .order-card').filter({ hasText: source })
      .getByRole('button', { name: '重新处理' }).click();
    await expect(page.locator('#inputText')).toHaveValue(source);
    await expect(page.locator('#inputCount')).toHaveText(`${source.length} 字`);
    await expect(page.locator('#protect')).toHaveValue('Vue');
    await expect(page.locator('#rewriteMode')).toHaveValue('business');
    await expect(page.locator('#rewriteTone')).toHaveValue('natural');
    await expect(page.locator('#rewriteLength')).toHaveValue('longer');
    await expect(page.locator('#outputText')).toHaveValue(`${source} 改写`);
    await page.locator('#closeHistoryBtn').click();
    await page.locator('#viewSourceBtn').click();
    await expect(page.locator('#outputText')).toHaveValue(source);
    await page.locator('#viewDiffBtn').click();
    await expect(page.locator('#diffOutput .diff-token').first()).toHaveText('历史');
    await expect(page.locator('#diffOutput .diff-token').first()).not.toHaveClass(/changed/);
  });

test('local accounts have no recharge entry', { timeout: TEST_TIMEOUT_MS }, async (t) => {
  const context = await createHarness(t);
  await openPage(context);
  await expect(context.page.locator('#pointsBalance')).toHaveText(`${INITIAL_POINTS} 积分`);
  await expect(context.page.locator('#rechargeBtn')).toBeHidden();
});

test('recharge opens the Haowu Pass shop in a new tab and refreshes the balance after returning',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const wallet = { balance: INITIAL_POINTS };
    const context = await createHarness(t, { passWallet: wallet });
    const { page } = context;
    let balanceRequests = 0;
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/api/points/balance') balanceRequests += 1;
    });
    await openPage(context);
    await expect(page.locator('#pointsBalance')).toHaveText(`${INITIAL_POINTS} 积分`);
    const rechargeBtn = page.locator('#rechargeBtn');
    await expect(rechargeBtn).toBeVisible();

    wallet.balance = PASS_TOPPED_UP_POINTS;
    // 没点过充值时回到页面不查余额
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await rechargeBtn.click();
    assert.deepEqual(await page.evaluate(() => window.__openedUrls), [[`${PASS_URL}/#shop`, '_blank', 'noopener']]);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('#pointsBalance')).toHaveText(`${PASS_TOPPED_UP_POINTS} 积分`);
    assert.equal(balanceRequests, 1);
  });
