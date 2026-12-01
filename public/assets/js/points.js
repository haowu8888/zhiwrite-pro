import { apiRequest } from './api.js';

export function createPointsController({ state, setStatus }) {
  const balanceNode = document.getElementById('pointsBalance');
  const emailNode = document.getElementById('userEmail');
  const adminBtn = document.getElementById('adminBtn');
  const estimateBadge = document.getElementById('estimateBadge');
  let estimateController = null;

  function renderAccount() {
    if (!state.user) {
      emailNode.textContent = '本地账户';
      balanceNode.textContent = '0 积分';
      adminBtn.classList.add('hidden');
      return;
    }
    emailNode.textContent = state.user.email;
    balanceNode.textContent = `${state.user.pointsBalance} 积分`;
    adminBtn.classList.toggle('hidden', state.user.role !== 'admin');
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

  async function estimate(text) {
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
        body: JSON.stringify({ text }),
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
