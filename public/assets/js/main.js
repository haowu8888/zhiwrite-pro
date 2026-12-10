import { createAuthController } from './auth.js';
import { createPointsController } from './points.js';
import { createProcessController } from './process.js';
import { createPassShopController } from './pass-shop.js';
import { createAdminController } from './admin.js';
import { createPaperController } from './paper.js';
import { createPaperEstimate } from './paper-estimate.js';
import { createViewSwitcher } from './views.js';
import { buildWordHtml, saveBlob } from './api.js';
import { showError, toast } from './ui.js';

const state = { user: null, aiConfigured: false, rewriteModes: [] };
const statusLine = document.getElementById('statusLine');

function setStatus(message) {
  statusLine.textContent = message;
}

const paperEstimate = createPaperEstimate({ state });
const points = createPointsController({ state, setStatus, onAccountRender: paperEstimate.render });
let views = null;
let rewrite = null;
const auth = createAuthController({
  state,
  setStatus,
  refreshAccount: points.renderAccount,
  onAccountChange: () => {
    views?.refresh();
    rewrite?.renderModes();
  }
});

const paper = createPaperController({ state, auth, points });
const admin = createAdminController({ refreshBalance: points.refreshBalance, onAiSettingsChange: () => auth.loadMe() });
views = createViewSwitcher({
  onShow: { paper: () => paper.onShow().catch(showError), admin: admin.show },
  onHide: { admin: admin.leave },
  canShow: (view) => view !== 'admin' || state.user?.role === 'admin'
});

rewrite = createProcessController({ state, auth, points, setStatus });
createPassShopController({ state, auth, points });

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

views.start();
const prefillText = new URLSearchParams(location.search).get('text');
const inputBox = document.getElementById('inputText');
if (prefillText && inputBox && !inputBox.value) {
  inputBox.value = prefillText;
  inputBox.dispatchEvent(new Event('input'));
}
auth.loadMe().catch((err) => {
  setStatus(err.message);
  showError(err);
});
