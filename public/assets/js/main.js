import { createAuthController } from './auth.js';
import { createPointsController } from './points.js';
import { createProcessController } from './process.js';
import { createRechargeController } from './recharge.js';
import { createAdminController } from './admin.js';
import { buildWordHtml, saveBlob } from './api.js';
import { showError, toast } from './ui.js';

const state = { user: null };
const statusLine = document.getElementById('statusLine');

function setStatus(message) {
  statusLine.textContent = message;
}

const points = createPointsController({ state, setStatus });
const auth = createAuthController({
  state,
  setStatus,
  refreshAccount: points.renderAccount
});

createProcessController({ state, auth, points, setStatus });
createRechargeController({ state, auth, points, setStatus });
createAdminController({ refreshBalance: points.refreshBalance, onAiSettingsChange: () => auth.loadMe() });

document.getElementById('copyBtn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(document.getElementById('outputText').value);
    toast('已复制到剪贴板。', { tone: 'success' });
  } catch {
    toast('复制失败：浏览器没有授予剪贴板权限，请手动选中文字复制。', { tone: 'error' });
  }
});

document.getElementById('exportBtn').addEventListener('click', () => {
  const text = document.getElementById('outputText').value;
  if (!text) {
    toast('还没有改写结果，先处理一段文本再导出。');
    return;
  }
  saveBlob(new Blob([buildWordHtml(text)], { type: 'application/msword' }), '改写结果.doc');
});

auth.loadMe().catch((err) => {
  setStatus(err.message);
  showError(err);
});
