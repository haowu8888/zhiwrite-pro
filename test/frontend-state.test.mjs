import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import request from 'supertest';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp, TEST_USER_EMAIL } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 30000;
const EXPIRED_AT = '2000-01-01T00:00:00.000Z';
let browser;

before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

async function createHarness(t, { paymentFetch } = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({
    config: { appOrigin: baseUrl },
    paymentFetch,
    aiFetch: async (_url, options) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: {
        content: `${JSON.parse(options.body).messages.at(-1).content} 改写`
      } }] })
    })
  });
  server.on('request', context.app);
  const browserContext = await browser.newContext();
  await browserContext.addInitScript(() => {
    window.__openedPayUrls = [];
    window.open = (url) => {
      window.__openedPayUrls.push(String(url));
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

async function createOrder({ app }) {
  const response = await request(app).post('/api/recharge/orders')
    .send({ packageId: 'starter', paymentMethod: 'wechat' }).expect(201);
  return response.body.order;
}

function expireOrder({ db }, orderId) {
  db.prepare('UPDATE recharge_orders SET expires_at = ? WHERE id = ?').run(EXPIRED_AT, orderId);
}

async function createInactiveOrders(context) {
  const expired = await createOrder(context);
  expireOrder(context, expired.id);
  const paid = await createOrder(context);
  context.db.prepare("UPDATE recharge_orders SET status = 'paid', external_trade_no = 'PAID-1' WHERE id = ?")
    .run(paid.id);
  const legacyRejected = await createOrder(context);
  context.db.prepare("UPDATE recharge_orders SET status = 'rejected', reject_reason = '历史拒绝' WHERE id = ?")
    .run(legacyRejected.id);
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

test('refresh restores pending order checkout while inactive orders have no continue action',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    let remotePaid = false;
    const context = await createHarness(t, {
      paymentFetch: async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(remotePaid
          ? { code: 1, status: 1, money: '9.90', trade_no: 'SYNC-UI-1', type: 'wxpay' }
          : { code: 1, status: 0 })
      })
    });
    const { page, app } = context;
    const pending = await createOrder(context);
    await createInactiveOrders(context);
    await openPage(context);
    await page.reload();
    await expect(page.locator('#statusLine')).toHaveText(`已登录 ${TEST_USER_EMAIL}，可以开始处理文本。`);
    await page.locator('#rechargeBtn').click();
    await expect(page.locator('#orderList [data-action="continue"]')).toHaveCount(1);
    await page.locator(`[data-action="continue"][data-order-id="${pending.id}"]`).click();
    await expect(page.locator('#paymentPanel')).toBeVisible();
    await expect(page.locator('#orderInfo')).toContainText(pending.orderNo);
    const href = await page.locator('#openPayLink').getAttribute('href');
    assert.match(href, /\/submit\.php\?/);
    remotePaid = true;
    await page.locator('#syncOrderBtn').click();
    await expect(page.locator('#paymentPanel')).toBeHidden();
    await expect(page.locator('#pointsBalance')).toHaveText('12 积分');
    await expect(page.locator('#orderList [data-action="continue"]')).toHaveCount(0);
    const orders = await request(app).get('/api/recharge/orders').expect(200);
    const settled = orders.body.orders.find((order) => order.id === pending.id);
    assert.equal(settled.status, 'paid');
  });

test('continuing an expired order is blocked by the server and shows an error toast',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t);
    const { page } = context;
    const pending = await createOrder(context);
    await openPage(context);
    await page.locator('#rechargeBtn').click();
    await expect(page.locator(`[data-action="continue"][data-order-id="${pending.id}"]`)).toBeVisible();
    expireOrder(context, pending.id);
    await page.locator(`[data-action="continue"][data-order-id="${pending.id}"]`).click();
    await expect(page.locator('#toastRegion .toast-error')).toContainText('已过期或不可继续支付');
    await expect(page.locator('#paymentPanel')).toBeHidden();
  });
