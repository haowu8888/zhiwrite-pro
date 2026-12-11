import { readFileSync } from 'node:fs';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import request from 'supertest';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp, TEST_USER_EMAIL } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 30000;
const INSUFFICIENT_POINTS_TEXT_LENGTH = 3001;
const ADJUSTED_POINTS = 5;
const INITIAL_POINTS = 2;
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function createHarness(t, { aiFetch = defaultAiFetch } = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({ config: { appOrigin: baseUrl }, aiFetch });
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

async function defaultAiFetch(_url, options) {
  return { ok: true, status: 200,
    text: async () => JSON.stringify({ choices: [{ message: {
      content: `${JSON.parse(options.body).messages.at(-1).content} 改写`
    } }] }) };
}

async function openPage({ page, baseUrl }) {
  await page.goto(baseUrl);
  await expect(page.locator('#statusLine')).toHaveText(`已登录 ${TEST_USER_EMAIL}，可以开始处理文本。`);
}

test('a rejected new submission preserves the completed source and result',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t);
    const { page } = context;
    const source = '此前成功原文';
    await openPage(context);
    await page.locator('#inputText').fill(source);
    await page.locator('#startBtn').click();
    await expect(page.locator('#outputText')).toHaveValue(`${source} 改写`);
    await expect(page.locator('#startBtn')).toBeEnabled();
    await page.locator('#inputText').fill('新'.repeat(INSUFFICIENT_POINTS_TEXT_LENGTH));
    await page.locator('#startBtn').click();
    await expect(page.locator('#toastRegion .toast-error')).toContainText('积分余额不足');
    await page.locator('#viewSourceBtn').click();
    await expect(page.locator('#outputText')).toHaveValue(source);
    await page.locator('#viewResultBtn').click();
    await expect(page.locator('#outputText')).toHaveValue(`${source} 改写`);
  });

test('a failed history retry preserves the previous completed pair',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t, { aiFetch: async (url, options) => {
      if (JSON.parse(options.body).messages.at(-1).content === '失败原文') {
        return { ok: false, status: 503, text: async () => '' };
      }
      return defaultAiFetch(url, options);
    } });
    const { page, app } = context;
    await request(app).post('/api/process').send({ text: '失败原文' }).expect(503);
    await openPage(context);
    await page.locator('#inputText').fill('成功原文');
    await page.locator('#startBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('成功原文 改写');
    await page.locator('#historyBtn').click();
    await page.locator('#processHistory .order-card').filter({ hasText: '失败原文' })
      .getByRole('button', { name: '重新处理' }).click();
    await expect(page.locator('#toastRegion .toast-error')).toContainText('AI 上游服务异常');
    await page.locator('#closeHistoryBtn').click();
    await page.locator('#viewSourceBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('成功原文');
    await page.locator('#viewResultBtn').click();
    await expect(page.locator('#outputText')).toHaveValue('成功原文 改写');
  });

test('admin adjustments refresh the account balance',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t);
    const { page } = context;
    await openPage(context);
    await page.locator('#adminBtn').click();
    await page.locator('#adminTabUsers').click();
    await page.locator('#adminUsers [data-action="adjust"]').click();
    await page.locator('#action-points').fill(String(ADJUSTED_POINTS));
    await page.locator('#action-reason').fill('浏览器调账测试');
    await expect(page.locator('#actionPreview')).toHaveText(
      `调整后余额：${INITIAL_POINTS} → ${INITIAL_POINTS + ADJUSTED_POINTS} 积分`);
    await page.locator('#actionSubmit').click();
    const adjustedBalance = INITIAL_POINTS + ADJUSTED_POINTS;
    await expect(page.locator('#pointsBalance')).toHaveText(`${adjustedBalance} 积分`);
  });

test('submission locks the button during estimation and retains the captured options',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t);
    const { page, db } = context;
    await openPage(context);
    await page.locator('#inputText').fill('提交时原文');
    await page.locator('#protect').fill('Vue');
    await page.locator('#rewriteMode').selectOption('business');
    let release;
    let started;
    const waiting = new Promise((resolve) => { release = resolve; });
    const requestStarted = new Promise((resolve) => { started = resolve; });
    await page.route('**/api/process/estimate', async (route) => {
      started();
      await waiting;
      await route.continue();
    });
    await page.locator('#startBtn').click();
    await requestStarted;
    await expect(page.locator('#startBtn')).toBeDisabled();
    await page.locator('#protect').fill('React');
    await page.locator('#rewriteMode').selectOption('plain');
    release();
    await expect(page.locator('#outputText')).toHaveValue('提交时原文 改写');
    const job = db.prepare('SELECT options_json FROM process_jobs ORDER BY id DESC LIMIT 1').get();
    assert.equal(JSON.parse(job.options_json).protect, 'Vue');
    assert.equal(JSON.parse(job.options_json).mode, 'business');
  });

test('Chinese diff highlights the replacement and preserves paragraph whitespace',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const result = '今天下午讨论。\n  第二段😀';
    const context = await createHarness(t, { aiFetch: async () => ({
      ok: true, status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: result } }] })
    }) });
    const { page } = context;
    await openPage(context);
    await page.locator('#inputText').fill('今天下午开会。\n  第二段😀');
    await page.locator('#startBtn').click();
    await expect(page.locator('#outputText')).toHaveValue(result);
    await page.locator('#viewDiffBtn').click();
    const diff = page.locator('#diffOutput');
    await expect(diff.locator('.changed')).toHaveText('讨论');
    await expect(page.locator('#sourceDiffOutput .removed')).toHaveText('开会');
    await page.locator('#toggleSourceDiffBtn').click();
    await expect(page.locator('#sourceDiffOutput')).toBeHidden();
    assert.equal(await diff.evaluate((node) => getComputedStyle(node).whiteSpace), 'pre-wrap');
    assert.equal(await diff.innerText(), result);
  });

test('quick actions, protect memory, protect alert, and full-text transfer from free tool work',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const context = await createHarness(t, { aiFetch: async () => ({
      ok: true, status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '只保留了 Vue 的改稿' } }] })
    }) });
    const { page, baseUrl } = context;
    const longText = '测试段落。'.repeat(400);
    await page.goto(`${baseUrl}/tools/text-check`);
    await page.locator('#toolInputText').fill(longText);
    await page.locator('#sendToRewriteBtn').click();
    await expect(page.locator('#inputText')).toHaveValue(longText);
    await expect(page.locator('#estimateBadge')).toHaveText('预计扣 2 积分');

    await page.locator('#clearInputBtn').click();
    await expect(page.locator('#inputText')).toHaveValue('');
    await expect(page.locator('#clearInputBtn')).toBeHidden();

    await page.locator('#inputText').fill('使用 Vue 和 API 的段落');
    await page.locator('#protect').fill('Vue、API');
    await page.locator('#startBtn').click();
    await expect(page.locator('#protectAlert')).toContainText('未保留保护词：API');

    await page.locator('#viewSourceBtn').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportBtn').click();
    const download = await downloadPromise;
    assert.match(download.suggestedFilename(), /^学术降重-综合改写-\d{8}\.doc$/);
    const exportedHtml = readFileSync(await download.path(), 'utf8');
    assert.match(exportedHtml, /只保留了 Vue 的改稿/);
    assert.doesNotMatch(exportedHtml, /使用 Vue 和 API 的段落/);

    await page.locator('#useOutputBtn').click();
    await expect(page.locator('#inputText')).toHaveValue('只保留了 Vue 的改稿');
    await page.reload();
    await expect(page.locator('#protect')).toHaveValue('Vue、API');
  });
