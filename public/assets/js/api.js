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

export function formatMoney(cents) {
  return (cents / 100).toFixed(1);
}

export function buildWordHtml(text) {
  const body = String(text || '')
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
  // Word 打开 HTML 版 .doc 时按 meta 声明解码，缺少 charset 会按系统编码读成乱码。
  return [
    '\ufeff<html xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">',
    '<head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=utf-8">',
    '<title>改写结果</title></head>',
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
