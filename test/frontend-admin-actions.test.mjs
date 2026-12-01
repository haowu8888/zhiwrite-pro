import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import request from 'supertest';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp, TEST_USER_EMAIL } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 30000;
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function openAdmin(t) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({ config: { appOrigin: baseUrl } });
  server.on('request', context.app);
  const browserContext = await browser.newContext();
  t.after(async () => {
    await browserContext.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    context.db.close();
  });
  const page = await browserContext.newPage();
  page.on('dialog', () => assert.fail('不应再出现浏览器原生弹窗'));
  await page.goto(baseUrl);
  await expect(page.locator('#statusLine')).toHaveText(`已登录 ${TEST_USER_EMAIL}，可以开始处理文本。`);
  await page.locator('#adminBtn').click();
  await expect(page.locator('#adminUsers [data-action="adjust"]')).toBeVisible();
  return { ...context, page };
}

function ledgerCount(db) {
  return db.prepare('SELECT COUNT(*) AS total FROM point_ledger').get().total;
}

test('deducting more than the balance is blocked inside the dialog and cancel submits nothing',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, db } = await openAdmin(t);
    const before = ledgerCount(db);
    await page.locator('#adminUsers [data-action="adjust"]').click();
    await expect(page.locator('#actionDetails')).toContainText(TEST_USER_EMAIL);
    await page.getByRole('radio', { name: '扣除积分' }).check();
    await page.locator('#action-points').fill('5');
    await expect(page.locator('#actionPreview')).toHaveText('余额不足，最多只能扣除 2 积分。');
    await expect(page.locator('#actionSubmit')).toHaveText('确认扣除 5 积分');
    await page.locator('#action-reason').fill('测试');
    await page.locator('#actionSubmit').click();
    await expect(page.locator('#actionError')).toHaveText('余额不足，最多只能扣除 2 积分。');
    await page.locator('#actionCancel').click();
    await expect(page.locator('#actionDialog')).toBeHidden();
    assert.equal(ledgerCount(db), before);
  });

test('deduction with a suggested reason updates the ledger and shows a toast',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, db } = await openAdmin(t);
    await page.locator('#adminUsers [data-action="adjust"]').click();
    await page.getByRole('radio', { name: '扣除积分' }).check();
    await page.locator('#action-points').fill('1');
    await page.getByRole('button', { name: '误充值扣回' }).click();
    await expect(page.locator('#action-reason')).toHaveValue('误充值扣回');
    await page.locator('#actionSubmit').click();
    await expect(page.locator('#toastRegion .toast-success')).toContainText('余额已调整为 1 积分');
    await expect(page.locator('#pointsBalance')).toHaveText('1 积分');
    const row = db.prepare("SELECT points, note FROM point_ledger WHERE type = 'adjust'").get();
    assert.deepEqual({ ...row }, { points: -1, note: '误充值扣回' });
  });

test('rejecting an order requires a reason and server errors stay inside the dialog',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, app, db } = await openAdmin(t);
    const order = (await request(app).post('/api/recharge/orders').send({ packageId: 'starter' })).body.order;
    await page.locator('#adminFilterBtn').click();
    await page.locator(`#adminOrders [data-action="reject"][data-id="${order.id}"]`).click();
    await expect(page.locator('#actionDetails')).toContainText(order.orderNo);
    await page.locator('#actionSubmit').click();
    await expect(page.locator('#actionError')).toHaveText('请填写拒绝原因');
    await page.getByRole('button', { name: '未收到付款' }).click();
    db.prepare("UPDATE recharge_orders SET status = 'approved' WHERE id = ?").run(order.id);
    await page.locator('#actionSubmit').click();
    await expect(page.locator('#actionError')).toContainText('充值订单不存在或已审核');
    await expect(page.locator('#actionDialog')).toBeVisible();
    db.prepare("UPDATE recharge_orders SET status = 'pending_payment' WHERE id = ?").run(order.id);
    await page.locator('#actionSubmit').click();
    await expect(page.locator('#actionDialog')).toBeHidden();
    const stored = db.prepare('SELECT status, reject_reason FROM recharge_orders WHERE id = ?').get(order.id);
    assert.deepEqual({ ...stored }, { status: 'rejected', reject_reason: '未收到付款' });
  });

test('password reset can generate a visible random password',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, rawApp } = await openAdmin(t);
    const register = await request(rawApp).post('/api/auth/register')
      .send({ email: 'dave@example.com', password: 'dave-password' }).expect(201);
    await page.locator('#adminUserFilterBtn').click();
    await page.locator('#adminUsers tr', { hasText: 'dave@example.com' })
      .locator('[data-action="reset-password"]').click();
    await page.getByRole('button', { name: '随机生成' }).click();
    const password = await page.locator('#action-password').inputValue();
    assert.match(password, /^[A-Za-z0-9]{12}$/);
    await page.locator('#actionSubmit').click();
    await expect(page.locator('#toastRegion .toast-success')).toContainText('dave@example.com 的密码已重置');
    const oldCookie = register.headers['set-cookie'][0].split(';')[0];
    await request(rawApp).get('/api/me').set('Cookie', oldCookie).expect(401);
    await request(rawApp).post('/api/auth/login').send({ email: 'dave@example.com', password }).expect(200);
  });
