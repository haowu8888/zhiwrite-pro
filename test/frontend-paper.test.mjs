import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import request from 'supertest';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createTestApp } from '../server/test/helpers/test-app.js';

const TEST_TIMEOUT_MS = 40000;
const OUTLINE = { sections: [
  { heading: '一、引言', brief: '背景', targetChars: 1000 },
  { heading: '二、分析', brief: '分析', targetChars: 1000 },
  { heading: '三、结论', brief: '结论', targetChars: 1000 }
], searchKeywords: ['关键词甲', '关键词乙'] };
let browser;

before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

function fakeAi({ failSection = 0 } = {}) {
  let sections = 0;
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    const isOutline = body.messages[0].content.includes('拟定章节大纲');
    if (!isOutline && ++sections === failSection) return { ok: false, status: 503, text: async () => '' };
    const content = isOutline ? JSON.stringify(OUTLINE) : `正文第${sections}段。`.repeat(40);
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) };
  };
}

async function harness(t, options = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const context = createTestApp({ config: { appOrigin: baseUrl }, aiFetch: fakeAi(options) });
  server.on('request', context.app);
  await request(context.app).post(`/api/admin/users/${context.user.id}/adjust-points`).send({ points: 30, reason: '测试' });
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

async function createOutline(page) {
  await page.locator('#tabPaper').click();
  await expect(page).toHaveURL(/#paper$/);
  await page.locator('#paperTitle').fill('数字经济对县域就业的影响研究');
  await page.locator('#paperDiscipline').fill('经济学');
  await page.locator('#paperChars').fill('3000');
  await page.locator('#paperCreateBtn').click();
  await expect(page.locator('.outline-row')).toHaveCount(3);
}

test('outline edits are saved before writing and the finished paper shows references',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, baseUrl, db } = await harness(t);
    await page.goto(baseUrl);
    await createOutline(page);
    await page.locator('.outline-row').nth(1).locator('[data-field="heading"]').fill('二、实证分析');
    await page.locator('[data-action="add-section"]').click();
    await expect(page.locator('.outline-row')).toHaveCount(4);
    await page.locator('.outline-row').nth(3).locator('[data-field="targetChars"]').fill('500');
    await expect(page.locator('#outlineSummary')).toHaveText('共 4 章，计划 3500 字，预计扣 4 积分');
    await page.locator('.outline-row').nth(2).locator('[data-action="move-down"]').click();
    await expect(page.locator('.outline-row').nth(3).locator('[data-field="heading"]')).toHaveValue('三、结论');

    await page.locator('[data-action="start"]').click();
    await expect(page.locator('.paper-head .paper-status')).toHaveText('已完成', { timeout: 15000 });
    const headings = db.prepare('SELECT heading FROM paper_sections ORDER BY position').all().map((row) => row.heading);
    assert.deepEqual(headings, ['一、引言', '二、实证分析', '新章节 4', '三、结论']);
    await expect(page.locator('.doc-references')).toContainText('关键词甲');
    await expect(page.locator('#paperList .paper-list-item')).toContainText('已完成');
    await expect(page.locator('[data-action="export"]')).toBeVisible();
    await expect(page.locator('[data-action="detect"]')).toHaveCount(0);
  });

test('a failed chapter pauses the paper and can be resumed from the page',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, baseUrl } = await harness(t, { failSection: 2 });
    await page.goto(baseUrl);
    await createOutline(page);
    await page.locator('[data-action="start"]').click();
    await expect(page.locator('.paper-head .paper-status')).toHaveText('已暂停', { timeout: 15000 });
    await expect(page.locator('.paper-notice.notice-error')).toContainText('第 2 章生成失败');
    await expect(page.locator('.doc-section.doc-pending')).toHaveCount(2);
    await page.locator('[data-action="start"]').click();
    await expect(page.locator('.paper-head .paper-status')).toHaveText('已完成', { timeout: 15000 });
  });

test('deleting a paper asks for confirmation in the page',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, baseUrl, db } = await harness(t);
    await page.goto(baseUrl);
    await createOutline(page);
    await page.locator('[data-action="delete"]').click();
    await expect(page.locator('#actionDialog')).toBeVisible();
    await page.locator('#actionCancel').click();
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM papers').get().total, 1);
    await page.locator('[data-action="delete"]').click();
    await page.locator('#actionSubmit').click();
    await expect(page.locator('#paperList')).toContainText('还没有论文');
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM papers').get().total, 0);
  });

test('the new-paper form shows the estimated points and warns when the balance is short',
  { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const { page, baseUrl, app, user } = await harness(t);
    await request(app).post(`/api/admin/users/${user.id}/adjust-points`).send({ points: -25, reason: '测试' }).expect(200);
    await page.goto(`${baseUrl}/#paper`);
    const estimate = page.locator('#paperEstimate');
    await expect(estimate).toHaveText('预计消耗约 8 积分，当前余额 7 积分，不够写完全文，请联系管理员补充积分，或调低目标字数');
    await expect(estimate).toHaveClass(/is-short/);

    await page.locator('#paperChars').fill('6000');
    await expect(estimate).toHaveText('预计消耗约 6 积分，当前余额 7 积分');
    await expect(estimate).not.toHaveClass(/is-short/);

    await page.locator('#paperChars').fill('2000');
    await expect(estimate).toHaveText('目标字数填 3000–15000 字后显示预计消耗');
  });
