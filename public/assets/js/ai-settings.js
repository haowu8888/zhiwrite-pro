import { apiRequest } from './api.js';
import { toast } from './ui.js';

const ENDPOINT = '/api/admin/ai-settings';
const MS_PER_SECOND = 1000;

export function createAiSettingsController({ onChange }) {
  const nodes = getNodes();
  const view = { settings: { configured: false } };

  nodes.form.addEventListener('submit', (event) => {
    event.preventDefault();
    runWithButton(nodes.saveBtn, () => save(nodes, view, onChange));
  });
  nodes.testBtn.addEventListener('click', () => runWithButton(nodes.testBtn, () => testConnection(nodes)));
  nodes.modelsBtn.addEventListener('click', () => runWithButton(nodes.modelsBtn, () => fetchModels(nodes)));
  nodes.modelSelect.addEventListener('change', () => {
    if (nodes.modelSelect.value) nodes.model.value = nodes.modelSelect.value;
  });

  return {
    async load() {
      const data = await apiRequest(ENDPOINT);
      view.settings = data.settings;
      render(nodes, data.settings);
    }
  };

  async function runWithButton(button, action) {
    const buttons = [nodes.testBtn, nodes.saveBtn, nodes.modelsBtn];
    buttons.forEach((item) => { item.disabled = true; });
    const original = button.textContent;
    button.textContent = '请稍候...';
    try {
      await action();
    } catch (err) {
      showResult(nodes, err.requestId ? `${err.message}（请求编号 ${err.requestId}）` : err.message, false);
    } finally {
      buttons.forEach((item) => { item.disabled = false; });
      button.textContent = original;
    }
  }
}

async function save(nodes, view, onChange) {
  const data = await apiRequest(ENDPOINT, { method: 'PUT', body: JSON.stringify(readForm(nodes)) });
  const wasConfigured = view.settings.configured;
  view.settings = data.settings;
  render(nodes, data.settings);
  showResult(nodes, '已保存，新的处理任务会立即使用这套配置。', true);
  toast('AI 模型设置已保存。', { tone: 'success' });
  if (!wasConfigured) onChange?.();
}

async function testConnection(nodes) {
  showResult(nodes, '正在连接...', true);
  const data = await apiRequest(`${ENDPOINT}/test`, { method: 'POST', body: JSON.stringify(readForm(nodes)) });
  const seconds = (data.latencyMs / MS_PER_SECOND).toFixed(1);
  showResult(nodes, `连接成功，耗时 ${seconds} 秒，模型回复：${data.reply || '（空）'}`, true);
}

async function fetchModels(nodes) {
  const { baseUrl, apiKey } = readForm(nodes);
  const data = await apiRequest(`${ENDPOINT}/models`, { method: 'POST', body: JSON.stringify({ baseUrl, apiKey }) });
  if (data.models.length === 0) {
    nodes.picker.classList.add('hidden');
    showResult(nodes, '接口返回的模型列表是空的，请手动填写模型名称。', false);
    return;
  }
  const current = nodes.model.value.trim();
  const placeholder = new Option(`请选择（共 ${data.models.length} 个）`, '');
  nodes.modelSelect.replaceChildren(placeholder, ...data.models.map((id) => new Option(id, id, false, id === current)));
  nodes.picker.classList.remove('hidden');
  nodes.modelSelect.focus();
  showResult(nodes, `获取到 ${data.models.length} 个模型，在下拉框里选一个，或直接手动填写。`, true);
}

function readForm(nodes) {
  return {
    baseUrl: nodes.baseUrl.value.trim(),
    model: nodes.model.value.trim(),
    apiKey: nodes.apiKey.value.trim(),
    timeoutSeconds: Number(nodes.timeout.value)
  };
}

function render(nodes, settings) {
  nodes.state.textContent = settings.configured ? '已配置' : '未配置';
  nodes.state.classList.toggle('is-ready', settings.configured);
  nodes.state.classList.toggle('is-missing', !settings.configured);
  nodes.apiKey.value = '';
  if (!settings.configured) {
    nodes.apiKey.placeholder = '必填，例如 sk-...';
    showResult(nodes, '还没有配置 AI 模型，用户现在无法提交改写。填好后先点「测试连接」，再保存。', false);
    return;
  }
  nodes.baseUrl.value = settings.baseUrl;
  nodes.model.value = settings.model;
  nodes.timeout.value = String(settings.timeoutSeconds);
  nodes.apiKey.placeholder = `已保存 ${settings.apiKeyHint}，留空表示不修改`;
  showResult(nodes, '', true);
}

function showResult(nodes, message, ok) {
  nodes.result.textContent = message;
  nodes.result.classList.toggle('hidden', !message);
  nodes.result.classList.toggle('is-ok', ok);
  nodes.result.classList.toggle('is-error', !ok);
}

function getNodes() {
  const ids = {
    form: 'aiSettingsForm', state: 'aiSettingsState', baseUrl: 'aiBaseUrl', model: 'aiModel',
    apiKey: 'aiApiKey', timeout: 'aiTimeout', result: 'aiSettingsResult',
    testBtn: 'aiTestBtn', saveBtn: 'aiSaveBtn', modelsBtn: 'aiModelsBtn',
    picker: 'aiModelPicker', modelSelect: 'aiModelSelect'
  };
  return Object.fromEntries(Object.entries(ids).map(([key, id]) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`页面缺少必要元素 #${id}`);
    return [key, element];
  }));
}
