import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apiRequest, buildWordHtml } from '../../public/assets/js/api.js';

test('frontend apiRequest exposes backend error metadata', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    json: async () => ({
      code: 'NO_POINTS',
      message: '积分余额不足',
      requestId: 'req-frontend-test'
    })
  });

  await assert.rejects(
    () => apiRequest('/api/process', { method: 'POST' }),
    (err) => {
      assert.equal(err.message, '积分余额不足');
      assert.equal(err.code, 'NO_POINTS');
      assert.equal(err.requestId, 'req-frontend-test');
      return true;
    }
  );

  globalThis.fetch = originalFetch;
});

test('admin frontend includes operational summary panel', () => {
  const html = readFileSync('public/index.html', 'utf8');
  const adminJs = readFileSync('public/assets/js/admin.js', 'utf8');

  assert.match(html, /id="adminSummary"/);
  assert.match(html, /id="adminUserEmail"/);
  assert.match(html, /id="adminLedgerEmail"/);
  assert.match(html, /id="adminLedgerType"/);
  assert.equal(adminJs.includes('/api/admin/summary'), true);
  assert.equal(adminJs.includes('/api/admin/users?'), true);
  assert.equal(adminJs.includes('/api/admin/point-ledger?'), true);
});

test('admin frontend exposes paginated list controls', () => {
  const html = readFileSync('public/index.html', 'utf8');
  const adminJs = readFileSync('public/assets/js/admin.js', 'utf8');

  assert.match(html, /id="adminOrdersNext"/);
  assert.match(html, /id="adminUsersNext"/);
  assert.match(html, /id="adminLedgerNext"/);
  assert.match(adminJs, /PAGE_SIZE/);
  assert.match(adminJs, /meta/);
  assert.match(adminJs, /limit/);
});

test('recharge flow exposes automatic epay checkout controls without proof upload', () => {
  const html = readFileSync('public/index.html', 'utf8');
  const rechargeJs = readFileSync('public/assets/js/recharge.js', 'utf8');

  assert.match(html, /id="paymentMethodGroup"/);
  assert.match(html, /id="openPayLink"/);
  assert.match(html, /id="syncOrderBtn"/);
  assert.match(html, /id="paymentSettingsForm"/);
  assert.doesNotMatch(html, /id="proofInput"/);
  assert.doesNotMatch(html, /id="uploadProofBtn"/);
  assert.match(rechargeJs, /\/api\/recharge\/orders\/\$\{orderId\}\/sync/);
});

test('frontend exposes process options and accessibility affordances', () => {
  const html = readFileSync('public/index.html', 'utf8');
  const processJs = readFileSync('public/assets/js/process.js', 'utf8');

  assert.match(html, /class="skip-link"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /id="rewriteMode"/);
  assert.match(html, /id="rewriteTone"/);
  assert.match(html, /id="rewriteLength"/);
  assert.match(processJs, /protect\.value/);
  assert.match(processJs, /rewriteMode\.value/);
  assert.match(processJs, /points\.estimate\(text\)/);
});

test('frontend exposes async processing, diff views, tables, and e2e script', () => {
  const html = readFileSync('public/index.html', 'utf8');
  const processJs = readFileSync('public/assets/js/process.js', 'utf8');
  const adminJs = readFileSync('public/assets/js/admin.js', 'utf8');
  const adminRenderJs = readFileSync('public/assets/js/admin-render.js', 'utf8');
  const packageJson = readFileSync('package.json', 'utf8');

  assert.match(html, /id="viewDiffBtn"/);
  assert.match(html, /id="diffOutput"/);
  assert.match(html, /id="historyKeyword"/);
  assert.match(processJs, /\/api\/process\/jobs/);
  assert.match(processJs, /renderDiff/);
  assert.match(adminJs, /admin-render/);
  assert.match(adminRenderJs, /<table/);
  assert.match(packageJson, /"test:e2e"/);
});

test('word export html escapes generated text', () => {
  const html = buildWordHtml('第一行\n<script>alert("x")</script> & <b>粗体</b>');

  assert.match(html, /<p>第一行<\/p>/);
  assert.match(
    html,
    /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; &lt;b&gt;粗体&lt;\/b&gt;/
  );
  assert.doesNotMatch(html, /<script>/);
});

test('word export html declares utf-8 so Word does not decode Chinese as GBK', () => {
  const html = buildWordHtml('中文');
  assert.ok(html.startsWith('\ufeff'));
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /urn:schemas-microsoft-com:office:word/);
});
