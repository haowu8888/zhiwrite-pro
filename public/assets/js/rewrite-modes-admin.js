import { apiRequest, escapeHtml } from './api.js';
import { renderState, requireNodes, runBusy, showResult } from './settings-form.js';
import { toast } from './ui.js';

const ENDPOINT = '/api/admin/rewrite-modes';
const MAX_MODES = 10;
const MAX_NAME_LENGTH = 12;
const MAX_PROMPT_LENGTH = 3000;

/** 后台「自定义改写模式」：编辑中的模式保存在 view.rows，DOM 只负责展示和收集输入。 */
export function createRewriteModesAdminController({ onChange } = {}) {
  const nodes = requireNodes({
    state: 'modesAdminState',
    form: 'modesForm',
    rows: 'modesRows',
    result: 'modesResult',
    addBtn: 'modesAddBtn',
    saveBtn: 'modesSaveBtn'
  });
  const view = { nodes, rows: [], onChange };
  bindEvents(view);
  return { load: () => load(view) };
}

function bindEvents(view) {
  const { nodes } = view;
  nodes.rows.addEventListener('input', (event) => {
    const input = event.target.closest('[data-field]');
    if (!input) return;
    const index = Number(input.closest('[data-index]').dataset.index);
    view.rows = view.rows.map((row, i) => (i === index ? { ...row, [input.dataset.field]: input.value } : row));
  });
  nodes.rows.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action="remove-mode"]');
    if (!button) return;
    const index = Number(button.closest('[data-index]').dataset.index);
    view.rows = view.rows.filter((row, i) => i !== index);
    renderRows(view);
  });
  nodes.addBtn.onclick = () => {
    view.rows = [...view.rows, { id: '', name: '', prompt: '' }];
    renderRows(view);
    nodes.rows.querySelector('[data-index]:last-child input')?.focus();
  };
  nodes.form.addEventListener('submit', (event) => {
    event.preventDefault();
    runBusy({ buttons: [nodes.addBtn, nodes.saveBtn], button: nodes.saveBtn, result: nodes.result,
      action: () => save(view) }).then(() => updateAddButton(view));
  });
}

async function load(view) {
  apply(view, await apiRequest(ENDPOINT));
}

async function save(view) {
  const data = await apiRequest(ENDPOINT, {
    method: 'PUT',
    body: JSON.stringify({ modes: view.rows.map(({ id, name, prompt }) => ({ id, name, prompt })) })
  });
  apply(view, data);
  showResult(view.nodes.result, '已保存，用户刷新页面后就能在「模式」里选到。', true);
  toast('改写模式已保存。', { tone: 'success' });
}

function apply(view, { modes }) {
  view.rows = modes.map(({ id, name, prompt }) => ({ id, name, prompt }));
  renderState(view.nodes.state, modes.length > 0, { on: `${modes.length} 个`, off: '未添加' });
  renderRows(view);
  view.onChange?.(modes);
}

function renderRows(view) {
  view.nodes.rows.innerHTML = view.rows.length
    ? view.rows.map(renderRow).join('')
    : '<p class="form-hint mode-empty">还没有自定义模式，点「添加模式」新建一个。</p>';
  updateAddButton(view);
}

function renderRow(row, index) {
  return `<div class="mode-row" data-index="${index}">
    <label>名称<input data-field="name" value="${escapeHtml(row.name)}" maxlength="${MAX_NAME_LENGTH}" autocomplete="off" placeholder="例如 小红书风格"></label>
    <button type="button" class="text-btn" data-action="remove-mode">删除</button>
    <label class="mode-prompt">提示词<textarea data-field="prompt" rows="5" maxlength="${MAX_PROMPT_LENGTH}" spellcheck="false" placeholder="例如：改写成小红书笔记的口吻，句子短，多用第一人称，保留原文所有信息，不加表情符号。">${escapeHtml(row.prompt)}</textarea></label>
  </div>`;
}

function updateAddButton(view) {
  view.nodes.addBtn.disabled = view.rows.length >= MAX_MODES;
}
