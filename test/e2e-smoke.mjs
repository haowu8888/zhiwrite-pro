import { chromium } from 'playwright';

const baseUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: '智写无忧 Pro' }).waitFor();
  await page.getByText('请先登录或注册账号。', { exact: true }).waitFor();
  await page.getByRole('button', { name: '登录 / 注册' }).click();
  await page.getByRole('heading', { name: '登录 / 注册' }).waitFor();
  await page.locator('#closeAuthBtn').click();
} finally {
  await browser.close();
}
