import { createAuthController } from './auth.js';
import { createPointsController } from './points.js';
import { createProcessController } from './process.js';
import { createRechargeController } from './recharge.js';
import { createAdminController } from './admin.js';
import { buildWordHtml } from './api.js';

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
createAdminController({ setStatus, refreshBalance: points.refreshBalance });

document.getElementById('copyBtn').addEventListener('click', async () => {
  await navigator.clipboard.writeText(document.getElementById('outputText').value);
  setStatus('结果已复制。');
});

document.getElementById('exportBtn').addEventListener('click', () => {
  const text = document.getElementById('outputText').value;
  if (!text) {
    alert('没有可导出的内容');
    return;
  }
  const blob = new Blob([buildWordHtml(text)], {
    type: 'application/msword'
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = '降重结果.doc';
  link.click();
});

auth.loadMe().catch((err) => {
  setStatus(err.message);
  alert(err.message);
});
