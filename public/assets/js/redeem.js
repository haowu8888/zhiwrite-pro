import { apiRequest } from './api.js';
import { requireNodes } from './settings-form.js';
import { showError, toast } from './ui.js';

/** 充值窗口里的兑换码输入；load() 在打开充值窗口时调用，读取购买链接。 */
export function createRedeemController({ points, setStatus }) {
  const nodes = requireNodes({
    form: 'redeemForm',
    input: 'redeemCodeInput',
    submit: 'redeemSubmitBtn',
    purchaseHint: 'redeemPurchaseHint',
    purchaseLink: 'redeemPurchaseLink'
  });

  nodes.form.addEventListener('submit', (event) => {
    event.preventDefault();
    redeem().catch((err) => {
      setStatus(err.message);
      showError(err);
    });
  });

  async function redeem() {
    const code = nodes.input.value.trim();
    if (!code) {
      nodes.input.focus();
      throw new Error('请先输入兑换码。');
    }
    nodes.submit.disabled = true;
    try {
      const data = await apiRequest('/api/redeem', { method: 'POST', body: JSON.stringify({ code }) });
      nodes.input.value = '';
      await points.refreshBalance();
      const message = `兑换成功，到账 ${data.points} 积分，当前余额 ${data.pointsBalance} 积分。`;
      setStatus(message);
      toast(message, { tone: 'success' });
    } finally {
      nodes.submit.disabled = false;
    }
  }

  return {
    async load() {
      const { purchaseUrl } = await apiRequest('/api/redeem/config');
      nodes.purchaseHint.classList.toggle('hidden', !purchaseUrl);
      if (purchaseUrl) nodes.purchaseLink.href = purchaseUrl;
      else nodes.purchaseLink.removeAttribute('href');
      return { purchaseUrl };
    }
  };
}
