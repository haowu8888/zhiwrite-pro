import { apiRequest } from './api.js';
import { renderState, requireNodes, runBusy, showResult } from './settings-form.js';
import { toast } from './ui.js';

const ENDPOINT = '/api/admin/payment-settings';
const MS_PER_SECOND = 1000;

export function createPaymentSettingsController({ onChange } = {}) {
  const nodes = requireNodes({
    form: 'paymentSettingsForm',
    state: 'paymentSettingsState',
    gatewayUrl: 'paymentGatewayUrl',
    pid: 'paymentPid',
    key: 'paymentKey',
    publicUrl: 'paymentPublicUrl',
    channelWechat: 'paymentChannelWechat',
    channelAlipay: 'paymentChannelAlipay',
    callbackHint: 'paymentCallbackHint',
    result: 'paymentSettingsResult',
    clearBtn: 'paymentClearBtn',
    testBtn: 'paymentTestBtn',
    saveBtn: 'paymentSaveBtn'
  });

  const busy = (button, action) => runBusy({
    buttons: [nodes.clearBtn, nodes.testBtn, nodes.saveBtn], button, result: nodes.result, action
  });

  const readPayload = () => {
    const channels = [];
    if (nodes.channelWechat.checked) channels.push('wechat');
    if (nodes.channelAlipay.checked) channels.push('alipay');
    return JSON.stringify({
      gatewayUrl: nodes.gatewayUrl.value.trim(),
      pid: nodes.pid.value.trim(),
      key: nodes.key.value.trim(),
      publicUrl: nodes.publicUrl.value.trim(),
      channels
    });
  };

  function render(settings) {
    renderState(nodes.state, Boolean(settings.configured), { on: '已启用', off: '未配置' });
    nodes.gatewayUrl.value = settings.gatewayUrl || '';
    nodes.pid.value = settings.pid || '';
    nodes.key.value = '';
    nodes.key.placeholder = settings.configured
      ? `已保存 ${settings.keyHint}，留空表示不修改`
      : '易支付商户密钥';
    nodes.publicUrl.value = settings.publicUrl || '';
    const channels = new Set(settings.channels || ['wechat', 'alipay']);
    nodes.channelWechat.checked = channels.has('wechat');
    nodes.channelAlipay.checked = channels.has('alipay');
    nodes.clearBtn.classList.toggle('hidden', !settings.configured);
    nodes.callbackHint.textContent = `异步通知地址：${settings.notifyUrl}`;
  }

  nodes.form.addEventListener('submit', (event) => {
    event.preventDefault();
    busy(nodes.saveBtn, async () => {
      const data = await apiRequest(ENDPOINT, { method: 'PUT', body: readPayload() });
      render(data.settings);
      showResult(nodes.result, '已保存，用户现在可以通过易支付在线扫码充值。', true);
      toast('在线支付配置已保存。', { tone: 'success' });
      await onChange?.();
    });
  });

  nodes.testBtn.addEventListener('click', () => busy(nodes.testBtn, async () => {
    showResult(nodes.result, '正在验证商户配置...', true);
    const data = await apiRequest(`${ENDPOINT}/test`, { method: 'POST', body: readPayload() });
    const seconds = (data.latencyMs / MS_PER_SECOND).toFixed(1);
    const balance = data.balance !== null ? `，商户余额 ${data.balance} 元` : '';
    showResult(nodes.result, `连接成功（商户 ${data.pid}${balance}），耗时 ${seconds} 秒。`, true);
  }));

  nodes.clearBtn.addEventListener('click', () => busy(nodes.clearBtn, async () => {
    const data = await apiRequest(ENDPOINT, { method: 'DELETE' });
    render(data.settings);
    showResult(nodes.result, '已停用在线支付配置。', true);
    await onChange?.();
  }));

  return {
    async load() {
      const data = await apiRequest(ENDPOINT);
      render(data.settings);
      showResult(nodes.result, '', true);
    }
  };
}
