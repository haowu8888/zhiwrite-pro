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

// raw=true 时不自动带管理员会话，用来模拟普通用户自己登录。
async function startPage(t, { raw = false } = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({ config: { appOrigin: baseUrl } });
  server.on('request', raw ? context.rawApp : context.app);
  const browserContext = await browser.newContext();
  t.after(async () => {
    await browserContext.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    context.db.close();
  });
  const page = await browserContext.newPage();
  page.on('dialog', () => assert.fail('不应再出现浏览器原生弹窗'));
  return { ...context, page, baseUrl };
}

async function openAdmin(t) {
  const context = await startPage(t);
  const { page, baseUrl } = context;
  await page.goto(baseUrl);
  await expect(page.locator('#statusLine')).toHaveText(`已登录 ${TEST_USER_EMAIL}，可以开始处理文本。`);
  await page.locator('#adminBtn').click();
  await page.locator('#adminTabUsers').click();
  await expect(page.locator('#adminUsers [data-action="adjust"]')).toBeVisible();
  return context;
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

test('admin can save and test epay payment settings from the admin panel',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, db } = await openAdmin(t);
    await page.locator('#adminTabPackages').click();
    await expect(page.locator('#paymentSettingsState')).not.toHaveText('读取中');
    await page.locator('#paymentGatewayUrl').fill('https://pay.browser.test');
    await page.locator('#paymentPid').fill('3030');
    await page.locator('#paymentKey').fill('browser-epay-secret-7777');
    await page.locator('#paymentTestBtn').click();
    await expect(page.locator('#paymentSettingsResult')).toContainText('连接成功');
    await page.locator('#paymentSaveBtn').click();
    await expect(page.locator('#toastRegion .toast-success')).toContainText('在线支付配置已保存');
    await expect(page.locator('#paymentKey')).toHaveValue('');
    const saved = JSON.parse(db.prepare("SELECT value_json FROM app_settings WHERE key = 'payment'").get().value_json);
    assert.equal(saved.gatewayUrl, 'https://pay.browser.test');
    assert.equal(saved.pid, '3030');
    assert.equal(saved.key, 'browser-epay-secret-7777');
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

test('admin page tabs live in the address bar and survive a reload',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page } = await openAdmin(t);
    await page.locator('#adminTabLedger').click();
    await expect(page).toHaveURL(/#admin\/ledger$/);
    await expect(page.locator('#adminUsers')).toBeHidden();
    await page.reload();
    await expect(page.locator('#adminView')).toBeVisible();
    await expect(page.locator('#adminTabLedger')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#adminLedger tbody tr').first()).toBeVisible();

    await page.locator('#tabPaper').click();
    await expect(page.locator('#adminView')).toBeHidden();
    await expect(page).toHaveURL(/#paper$/);
    // 回到后台时停在上次的分栏。
    await page.locator('#adminBtn').click();
    await expect(page.locator('#adminTabLedger')).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/#admin\/ledger$/);
    await page.locator('#adminTabOverview').click();
    await expect(page.locator('#adminSummary .metric-card').first()).toBeVisible();
  });

test('non-admin visitors opening #admin stay on the rewrite page',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, rawApp, baseUrl } = await startPage(t, { raw: true });
    await request(rawApp).post('/api/auth/register')
      .send({ email: 'erin@example.com', password: 'erin-password' }).expect(201);
    await page.goto(`${baseUrl}/#admin/users`);
    await expect(page.locator('#statusLine')).toHaveText('请先登录或注册账号。');
    await expect(page.locator('#adminView')).toBeHidden();
    await expect(page.locator('#rewriteView')).toBeVisible();
    await page.locator('#loginBtn').click();
    await page.locator('#authEmail').fill('erin@example.com');
    await page.locator('#authPassword').fill('erin-password');
    await page.locator('#loginSubmitBtn').click();
    await expect(page.locator('#userEmail')).toHaveText('erin@example.com');
    await expect(page.locator('#adminBtn')).toBeHidden();
    await expect(page.locator('#adminView')).toBeHidden();
    await expect(page.locator('#rewriteView')).toBeVisible();
  });

test('admin lists show times in the browser time zone',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, db } = await openAdmin(t);
    // 库里 CURRENT_TIMESTAMP 是 UTC，上海时区应显示 +8 小时。
    db.prepare("UPDATE point_ledger SET created_at = '2026-12-09 06:30:00'").run();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Shanghai' });
    await page.locator('#adminTabLedger').click();
    await expect(page.locator('#adminLedger thead th').first()).toHaveText('时间');
    await expect(page.locator('#adminLedger tbody tr').first().locator('td').first())
      .toHaveText('2026-12-09 14:30');
    await page.locator('#adminTabUsers').click();
    await expect(page.locator('#adminUsers thead')).toContainText('注册时间');
  });
