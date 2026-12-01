export async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  if (!response.ok) {
    const data = await response.json().catch(() => ({ message: '请求失败' }));
    throw createApiError(data, response.status);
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

  const blob = await response.blob();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function formatMoney(cents) {
  return (cents / 100).toFixed(1);
}

export function buildWordHtml(text) {
  const body = String(text || '')
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
  return `<html><body>${body}</body></html>`;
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
