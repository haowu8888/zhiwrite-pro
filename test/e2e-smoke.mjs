import { chromium } from 'playwright';

const baseUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: '智写无忧 Pro' }).waitFor();
  await page.getByText('本地账户已就绪，可以开始处理文本。', { exact: true }).waitFor();
  await page.getByRole('button', { name: '充值' }).click();
  await page.getByRole('heading', { name: '充值积分' }).waitFor();
  await page.getByRole('button', { name: '关闭' }).click();
  await page.getByRole('button', { name: '历史' }).click();
  await page.getByRole('heading', { name: '处理历史' }).waitFor();
} finally {
  await browser.close();
}
