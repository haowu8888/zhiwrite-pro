const OBJECT_URL_REVOKE_DELAY_MS = 1000;
let unauthorizedHandler = null;

export function onUnauthorized(handler) {
  unauthorizedHandler = handler;
}

export async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  if (!response.ok) {
    const data = await response.json().catch(() => ({ message: '请求失败' }));
    const err = createApiError(data, response.status);
    if (response.status === 401) unauthorizedHandler?.(err);
    throw err;
  }
  if (response.status === 204) {
    return null;
  }
  return response.json();
}

export async function apiDownload(path, filename) {
  const response = await fetch(path, { credentials: 'same-origin' });
  if (!response.ok) {
    const data = await response.json().catch(() => ({ message: '下载失败' }));
    throw new Error(data.message || data.error || `HTTP ${response.status}`);
  }

  saveBlob(await response.blob(), filename);
}

export function saveBlob(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  // 立即回收会让部分浏览器的下载失败，延后释放。
  setTimeout(() => URL.revokeObjectURL(link.href), OBJECT_URL_REVOKE_DELAY_MS);
}

// 精确到分，去掉末尾多余的 0：990 → 9.9，1234 → 12.34，1000 → 10。
export function formatMoney(cents) {
  return (cents / 100).toFixed(2).replace(/\.?0+$/, '');
}

// 库里有两种时间：SQLite CURRENT_TIMESTAMP（"2026-12-09 06:30:00"，UTC 不带时区）和 toISOString()。
// 统一按 UTC 解析，显示成浏览器本地时间「2026-12-09 14:30」；空值显示 —，解析不了原样显示。
const SQLITE_UTC_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/;

export function formatDateTime(value) {
  if (!value) return '—';
  const text = String(value);
  const date = new Date(SQLITE_UTC_PATTERN.test(text) ? `${text.replace(' ', 'T')}Z` : text);
  if (Number.isNaN(date.getTime())) return text;
  const pad = (number) => String(number).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function buildWordHtml(text) {
  return buildWordDocument({ title: '改写结果', blocks: [{ text }], showTitle: false });
}

/** 生成 Word 可打开的 HTML 文档：可选大标题 + 若干「小标题 + 正文」块。 */
export function buildWordDocument({ title, blocks, showTitle = true }) {
  const lines = (text) => String(text || '').split('\n').map((line) => `<p>${escapeHtml(line)}</p>`).join('');
  const body = [
    showTitle ? `<h1 style="text-align:center">${escapeHtml(title)}</h1>` : '',
    ...blocks.map((block) => `${block.heading ? `<h2>${escapeHtml(block.heading)}</h2>` : ''}${lines(block.text)}`)
  ].join('');
  // Word 打开 HTML 版 .doc 时按 meta 声明解码，缺少 charset 会按系统编码读成乱码。
  return [
    '\ufeff<html xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">',
    '<head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=utf-8">',
    `<title>${escapeHtml(title)}</title></head>`,
    `<body>${body}</body></html>`
  ].join('');
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function createApiError(data, status) {
  const err = new Error(data.message || data.error || `HTTP ${status}`);
  err.code = data.code || `HTTP_${status}`;
  err.requestId = data.requestId || '';
  return err;
}
