import { apiRequest } from './api.js';

export function createPointsController({ state, setStatus, onAccountRender }) {
  const balanceNode = document.getElementById('pointsBalance');
  const emailNode = document.getElementById('userEmail');
  const adminBtn = document.getElementById('adminBtn');
  const loginBtn = document.getElementById('loginBtn');
  const logoutBtn = document.getElementById('logoutBtn');
  const estimateBadge = document.getElementById('estimateBadge');
  let estimateController = null;

  function renderAccount() {
    const user = state.user;
    emailNode.textContent = user ? user.email : '未登录';
    balanceNode.textContent = `${user ? user.pointsBalance : 0} 积分`;
    adminBtn.classList.toggle('hidden', user?.role !== 'admin');
    loginBtn.classList.toggle('hidden', Boolean(user));
    logoutBtn.classList.toggle('hidden', !user);
    onAccountRender?.();
  }

  async function refreshBalance() {
    if (!state.user) {
      renderAccount();
      return;
    }
    const data = await apiRequest('/api/points/balance');
    state.user = { ...state.user, pointsBalance: data.pointsBalance };
    renderAccount();
  }

  function invalidateEstimate() {
    estimateController?.abort();
  }

  /** versions：同时生成几个版本，每个版本各扣一次积分。 */
  async function estimate(text, versions = 1) {
    invalidateEstimate();
    if (!state.user || !text.trim()) {
      estimateBadge.textContent = '预计扣 0 积分';
      return null;
    }
    const controller = new AbortController();
    estimateController = controller;
    try {
      const data = await apiRequest('/api/process/estimate', {
        method: 'POST',
        body: JSON.stringify({ text, versions }),
        signal: controller.signal
      });
      if (controller.signal.aborted) return null;
      estimateBadge.textContent = `预计扣 ${data.pointsRequired} 积分`;
      setStatus(`当前余额 ${data.balance} 积分，本次预计扣 ${data.pointsRequired} 积分。`);
      return data;
    } catch (err) {
      if (controller.signal.aborted) return null;
      throw err;
    }
  }

  return { renderAccount, refreshBalance, estimate, invalidateEstimate };
}
