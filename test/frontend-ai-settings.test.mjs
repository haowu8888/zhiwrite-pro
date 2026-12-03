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

async function openUnconfigured(t) {
  const calls = [];
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({
    config: { appOrigin: baseUrl },
    ai: false,
    payment: false,
    aiFetch: async (url, init) => {
      if (init.method === 'GET') {
        calls.push({ url, auth: init.headers.Authorization, method: 'GET' });
        return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'glm-5' }, { id: 'deepseek-chat' }] }) };
      }
      calls.push({ url, auth: init.headers.Authorization, model: JSON.parse(init.body).model });
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: '连接成功' } }] }) };
    }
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
  page.on('dialog', () => assert.fail('不应再出现浏览器原生弹窗'));
  await page.goto(baseUrl);
  return { ...context, page, calls };
}

test('admin configures the AI model in the browser, tests it and saves it',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, calls, db } = await openUnconfigured(t);
    await expect(page.locator('#statusLine')).toHaveText('AI 模型还没有配置，请先到「后台 → AI 模型」里填写并保存。');
    await page.locator('#adminBtn').click();
    await page.locator('#adminTabAi').click();
    await expect(page.locator('#aiSettingsState')).toHaveText('未配置');
    await expect(page.locator('#aiSettingsResult')).toContainText('还没有配置 AI 模型');

    await page.locator('#aiBaseUrl').fill('https://llm.example.com/v1');
    await page.locator('#aiModel').fill('glm-browser');
    await page.locator('#aiApiKey').fill('sk-from-browser-9876');
    await page.locator('#aiTimeout').fill('60');
    await page.locator('#aiTestBtn').click();
    await expect(page.locator('#aiSettingsResult')).toContainText('连接成功，耗时');
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM app_settings').get().total, 0);

    await page.locator('#aiSaveBtn').click();
    await expect(page.locator('#aiSettingsState')).toHaveText('已配置');
    await expect(page.locator('#aiApiKey')).toHaveValue('');
    await expect(page.locator('#aiApiKey')).toHaveAttribute('placeholder', '已保存 sk-…9876，留空表示不修改');
    await expect(page.locator('#statusLine')).toHaveText(`已登录 ${TEST_USER_EMAIL}，可以开始处理文本。`);
    assert.deepEqual(calls.at(-1), {
      url: 'https://llm.example.com/v1/chat/completions', auth: 'Bearer sk-from-browser-9876', model: 'glm-browser'
    });
  });

test('invalid AI settings show the server error inside the form',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page } = await openUnconfigured(t);
    await page.locator('#adminBtn').click();
    await page.locator('#adminTabAi').click();
    await expect(page.locator('#aiSettingsState')).toHaveText('未配置');
    await page.locator('#aiBaseUrl').fill('ftp://bad.example.com');
    await page.locator('#aiModel').fill('m');
    await page.locator('#aiApiKey').fill('sk-x');
    await page.locator('#aiSaveBtn').click();
    await expect(page.locator('#aiSettingsResult.is-error')).toContainText('接口地址必须是 http:// 或 https://');
    await expect(page.locator('#aiSettingsState')).toHaveText('未配置');
  });

test('admin fetches the model list and picks a model from it',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, calls } = await openUnconfigured(t);
    await page.locator('#adminBtn').click();
    await page.locator('#adminTabAi').click();
    await expect(page.locator('#aiSettingsState')).toHaveText('未配置');
    await expect(page.locator('#aiModelPicker')).toBeHidden();
    await page.locator('#aiBaseUrl').fill('https://llm.example.com/v1');
    await page.locator('#aiApiKey').fill('sk-list-browser');
    await page.locator('#aiModelsBtn').click();
    await expect(page.locator('#aiSettingsResult')).toHaveText('获取到 2 个模型，在下拉框里选一个，或直接手动填写。');
    await expect(page.locator('#aiModelSelect option')).toHaveText(['请选择（共 2 个）', 'deepseek-chat', 'glm-5']);
    await page.locator('#aiModelSelect').selectOption('glm-5');
    await expect(page.locator('#aiModel')).toHaveValue('glm-5');
    assert.deepEqual(calls.at(-1), { url: 'https://llm.example.com/v1/models', auth: 'Bearer sk-list-browser', method: 'GET' });
  });
