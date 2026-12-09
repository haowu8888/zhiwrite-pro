import { createAuthController } from './auth.js';
import { createPointsController } from './points.js';
import { createProcessController } from './process.js';
import { createRechargeController } from './recharge.js';
import { createRedeemController } from './redeem.js';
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
const redeem = createRedeemController({ points, setStatus });
createRechargeController({ state, auth, points, redeem, setStatus });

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
auth.loadMe()
  .then(() => handlePaymentReturnNotice(setStatus))
  .catch((err) => {
    setStatus(err.message);
    showError(err);
  });

function handlePaymentReturnNotice(updateStatus) {
  const params = new URLSearchParams(window.location.search);
  const payment = params.get('payment');
  if (!payment) return;
  const orderNo = params.get('orderNo');
  params.delete('payment');
  params.delete('orderNo');
  const nextQuery = params.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', nextUrl);
  if (payment === 'success') {
    const label = orderNo ? `订单 ${orderNo} 支付成功，积分已到账。` : '充值成功，积分已到账。';
    updateStatus(label);
    toast(label, { tone: 'success' });
    return;
  }
  const pendingLabel = '支付结果确认中，如已扣款请在“充值”记录中点刷新状态。';
  updateStatus(pendingLabel);
  toast(pendingLabel);
}
