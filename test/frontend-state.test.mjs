import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import request from 'supertest';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 15000;
const EXPIRED_AT = '2000-01-01T00:00:00.000Z';
const PROOF_FILE = {
  name: 'proof.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64'
  )
};
let browser;

before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

async function createHarness(t) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({
    config: { appOrigin: baseUrl },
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
  await expect(page.locator('#statusLine')).toHaveText('本地账户已就绪，可以开始处理文本。');
}

async function createOrder({ app }) {
  const response = await request(app).post('/api/recharge/orders')
    .send({ packageId: 'starter' }).expect(201);
  return response.body.order;
}

async function attachProof({ app }, orderId) {
  await request(app).post(`/api/recharge/orders/${orderId}/proof`)
    .field('paymentMethod', 'wechat')
    .attach('proof', PROOF_FILE.buffer, PROOF_FILE.name).expect(200);
}

function expireOrder({ db }, orderId) {
  db.prepare('UPDATE recharge_orders SET expires_at = ? WHERE id = ?').run(EXPIRED_AT, orderId);
}

async function createInactiveOrders(context) {
  const expired = await createOrder(context);
  expireOrder(context, expired.id);
  const uploaded = await createOrder(context);
  await attachProof(context, uploaded.id);
  const approved = await createOrder(context);
  await attachProof(context, approved.id);
  await request(context.app).post(`/api/admin/recharge-orders/${approved.id}/approve`).expect(200);
  const rejected = await createOrder(context);
  await attachProof(context, rejected.id);
  await request(context.app).post(`/api/admin/recharge-orders/${rejected.id}/reject`)
    .send({ reason: '测试拒绝' }).expect(200);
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

test('refresh restores pending order upload while inactive orders have no continue action',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t);
    const { page, app } = context;
    const pending = await createOrder(context);
    await createInactiveOrders(context);
    await openPage(context);
    await page.reload();
    await expect(page.locator('#statusLine')).toHaveText('本地账户已就绪，可以开始处理文本。');
    await page.locator('#rechargeBtn').click();
    await expect(page.locator('#orderList [data-order-id]')).toHaveCount(1);
    await page.locator(`[data-order-id="${pending.id}"]`).click();
    await expect(page.locator('#orderInfo')).toContainText(pending.orderNo);
    await page.locator('#proofInput').setInputFiles(PROOF_FILE);
    await page.locator('#uploadProofBtn').click();
    await expect(page.locator('#statusLine')).toHaveText('付款截图已上传，等待管理员审核。');
    await expect(page.locator('#paymentPanel')).toBeHidden();
    await expect(page.locator('#orderList [data-order-id]')).toHaveCount(0);
    const orders = await request(app).get('/api/recharge/orders').expect(200);
    const uploaded = orders.body.orders.find((order) => order.id === pending.id);
    assert.equal(uploaded.status, 'proof_uploaded');
    assert.equal(uploaded.hasProof, 1);
  });

test('upload refreshes server expiry and blocks stale selected order before sending proof',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t);
    const { page, db } = context;
    const pending = await createOrder(context);
    await openPage(context);
    await page.locator('#rechargeBtn').click();
    await page.locator(`[data-order-id="${pending.id}"]`).click();
    await expect(page.locator('#paymentPanel')).toBeVisible();
    expireOrder(context, pending.id);
    await page.locator('#proofInput').setInputFiles(PROOF_FILE);
    const proofRequests = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().endsWith('/proof')) proofRequests.push(req.url());
    });
    const dialogPromise = page.waitForEvent('dialog');
    await page.locator('#uploadProofBtn').click();
    const dialog = await dialogPromise;
    assert.match(dialog.message(), /已过期或不可继续付款/);
    await dialog.accept();
    await expect(page.locator('#paymentPanel')).toBeHidden();
    await expect(page.locator('#orderList [data-order-id]')).toHaveCount(0);
    assert.equal(proofRequests.length, 0);
    const order = db.prepare('SELECT proof_file_path FROM recharge_orders WHERE id = ?').get(pending.id);
    assert.equal(order.proof_file_path, null);
  });
