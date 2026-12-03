import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp, TEST_USER_EMAIL } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 60000;
const CODE_FORMAT = /^[2-9A-HJKMNP-Z]{4}(?:-[2-9A-HJKMNP-Z]{4}){3}$/;
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function openPage(t, overrides = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({ config: { appOrigin: baseUrl }, ...overrides });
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
  return { ...context, page };
}

test('admin generates codes, redeems one in the recharge dialog and voids another',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, db } = await openPage(t, { payment: false });
    await page.locator('#adminBtn').click();
    await page.locator('#adminTabRedeem').click();
    await expect(page.locator('#redeemAdminState')).toHaveText('未设购买链接');
    await page.locator('#redeemPurchaseUrl').fill('https://shop.example.test/item');
    await page.locator('#redeemSettingsSaveBtn').click();
    await expect(page.locator('#redeemAdminState')).toHaveText('已设购买链接');

    await page.locator('#redeemPoints').fill('35');
    await page.locator('#redeemCount').fill('2');
    await page.locator('#redeemNote').fill('闲鱼标准包');
    await page.locator('#redeemGenerateBtn').click();
    await expect(page.locator('#redeemOutput')).toBeVisible();
    await expect(page.locator('#redeemOutputInfo')).toContainText('2 张，每张 35 积分');
    const codes = (await page.locator('#redeemOutputCodes').inputValue()).split('\n');
    assert.equal(codes.length, 2);
    codes.forEach((code) => assert.match(code, CODE_FORMAT));
    await expect(page.locator('#redeemCodes tbody tr')).toHaveCount(2);

    await page.locator('#redeemCodes [data-action="disable-redeem"]').first().click();
    await expect(page.locator('#actionDialog')).toBeVisible();
    await page.locator('#actionSubmit').click();
    await expect(page.locator('#redeemCodes tbody')).toContainText('已作废');

    // 切到别的分栏明文还在，离开后台才清掉。
    await page.locator('#adminTabUsers').click();
    await page.locator('#adminTabRedeem').click();
    await expect(page.locator('#redeemOutputCodes')).not.toHaveValue('');
    await page.locator('#tabRewrite').click();
    await expect(page.locator('#adminView')).toBeHidden();
    await expect(page.locator('#redeemOutputCodes')).toHaveValue('');

    await page.locator('#rechargeBtn').click();
    await expect(page.locator('#paymentMethodRow')).toBeHidden();
    await expect(page.locator('#packageList .package-card')).toHaveCount(3);
    await expect(page.locator('#packageList a', { hasText: '去购买兑换码' }).first())
      .toHaveAttribute('href', 'https://shop.example.test/item');
    await expect(page.locator('#packageList button')).toHaveCount(0);
    await expect(page.locator('#redeemPurchaseLink')).toHaveAttribute('href', 'https://shop.example.test/item');
    const voided = db.prepare("SELECT code_hint FROM redeem_codes WHERE status = 'disabled'").get().code_hint;
    const usable = codes.find((code) => !code.endsWith(voided));
    await page.locator('#redeemCodeInput').fill(usable.toLowerCase());
    await page.locator('#redeemSubmitBtn').click();
    await expect(page.locator('#toastRegion .toast-success', { hasText: '到账 35 积分' })).toBeVisible();
    await expect(page.locator('#pointsBalance')).toHaveText('37 积分');
    await expect(page.locator('#redeemCodeInput')).toHaveValue('');

    await page.locator('#redeemCodeInput').fill(usable);
    await page.locator('#redeemSubmitBtn').click();
    await expect(page.locator('#toastRegion .toast-error', { hasText: '已经被使用过了' })).toBeVisible();
  });

test('online payment section stays available when epay is configured',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page } = await openPage(t);
    await page.locator('#rechargeBtn').click();
    await expect(page.locator('#paymentMethodRow')).toBeVisible();
    await expect(page.locator('#packageList button', { hasText: '立即支付' })).toHaveCount(3);
    await expect(page.locator('#redeemPurchaseHint')).toBeHidden();
  });

test('admin edits package prices; recharge list and redeem presets follow',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, db } = await openPage(t);
    await page.locator('#adminBtn').click();
    await page.locator('#adminTabPackages').click();
    await expect(page.locator('#packagesAdminState')).toHaveText('默认价格');
    await expect(page.locator('#packagesRows .package-row')).toHaveCount(3);

    const second = page.locator('#packagesRows .package-row').nth(1);
    await second.locator('[data-field="price"]').fill('19.99');
    await second.locator('[data-field="points"]').fill('30');
    await page.locator('#packagesRows .package-row').nth(2).locator('[data-action="remove-package"]').click();
    await page.locator('#packagesAddBtn').click();
    const added = page.locator('#packagesRows .package-row').nth(2);
    await added.locator('[data-field="name"]').fill('年度包');
    await added.locator('[data-field="price"]').fill('199');
    await added.locator('[data-field="points"]').fill('500');
    await page.locator('#packagesSaveBtn').click();
    await expect(page.locator('#packagesAdminState')).toHaveText('已自定义');
    await expect(page.locator('#packagesResult')).toContainText('已保存');

    const stored = JSON.parse(db.prepare("SELECT value_json FROM app_settings WHERE key = 'recharge_packages'").get().value_json);
    assert.deepEqual(stored.packages.map((item) => [item.name, item.amountCents, item.points]),
      [['入门包', 990, 10], ['标准包', 1999, 30], ['年度包', 19900, 500]]);

    await page.locator('#adminTabRedeem').click();
    await page.locator('#redeemPackagePreset').selectOption({ label: '年度包 · 199 元 / 500 积分' });
    await expect(page.locator('#redeemPoints')).toHaveValue('500');
    await expect(page.locator('#redeemNote')).toHaveValue('年度包 199 元');

    await page.locator('#adminTabPackages').click();
    await page.locator('#packagesRows .package-row').nth(0).locator('[data-field="price"]').fill('abc');
    await page.locator('#packagesSaveBtn').click();
    await expect(page.locator('#packagesResult')).toContainText('第 1 个套餐价格');

    await page.locator('#tabRewrite').click();
    await page.locator('#rechargeBtn').click();
    await expect(page.locator('#packageList .package-card')).toHaveCount(3);
    await expect(page.locator('#packageList')).toContainText('19.99 元');
    await expect(page.locator('#packageList')).toContainText('500 积分');
  });
