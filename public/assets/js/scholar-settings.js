import { apiRequest } from './api.js';
import { renderState, requireNodes, runBusy, showResult } from './settings-form.js';
import { toast } from './ui.js';

const ENDPOINT = '/api/admin/scholar-settings';
const MS_PER_SECOND = 1000;

export function createScholarSettingsController() {
  const nodes = requireNodes({
    form: 'scholarSettingsForm', state: 'scholarSettingsState', apiKey: 'scholarApiKey',
    result: 'scholarSettingsResult', testBtn: 'scholarTestBtn', saveBtn: 'scholarSaveBtn', clearBtn: 'scholarClearBtn'
  });
  const busy = (button, action) => runBusy({
    buttons: [nodes.testBtn, nodes.saveBtn, nodes.clearBtn], button, result: nodes.result, action
  });
  const body = () => JSON.stringify({ apiKey: nodes.apiKey.value.trim() });

  function render(settings) {
    renderState(nodes.state, settings.hasKey, { on: '已填 Key', off: '未填 Key（额度很小）' });
    nodes.apiKey.value = '';
    nodes.apiKey.placeholder = settings.hasKey ? `已保存 ${settings.apiKeyHint}，留空表示不修改` : '选填';
    nodes.clearBtn.classList.toggle('hidden', !settings.hasKey);
  }

  nodes.form.addEventListener('submit', (event) => {
    event.preventDefault();
    busy(nodes.saveBtn, async () => {
      render((await apiRequest(ENDPOINT, { method: 'PUT', body: body() })).settings);
      showResult(nodes.result, '已保存，之后的文献检索会使用这个 Key。', true);
      toast('OpenAlex Key 已保存。', { tone: 'success' });
    });
  });
  nodes.testBtn.addEventListener('click', () => busy(nodes.testBtn, async () => {
    showResult(nodes.result, '正在检索...', true);
    const data = await apiRequest(`${ENDPOINT}/test`, { method: 'POST', body: body() });
    const seconds = (data.latencyMs / MS_PER_SECOND).toFixed(1);
    showResult(nodes.result, `检索成功，耗时 ${seconds} 秒，示例文献：${data.sample || '（无结果）'}`, true);
  }));
  nodes.clearBtn.addEventListener('click', () => busy(nodes.clearBtn, async () => {
    render((await apiRequest(ENDPOINT, { method: 'DELETE' })).settings);
    showResult(nodes.result, '已移除 Key，之后按免 Key 模式检索。', true);
  }));

  return {
    async load() {
      render((await apiRequest(ENDPOINT)).settings);
      showResult(nodes.result, '', true);
    }
  };
}
