import { apiRequest, escapeHtml, formatMoney } from './api.js';
import { renderState, requireNodes, runBusy, showResult } from './settings-form.js';
import { toast } from './ui.js';

const ENDPOINT = '/api/admin/recharge-packages';
const MAX_PACKAGES = 6;

/** 后台「充值套餐」：编辑中的套餐保存在 view.rows，DOM 只负责展示和收集输入。 */
export function createPackagesAdminController({ onChange } = {}) {
  const nodes = requireNodes({
    state: 'packagesAdminState',
    form: 'packagesForm',
    rows: 'packagesRows',
    result: 'packagesResult',
    addBtn: 'packagesAddBtn',
    saveBtn: 'packagesSaveBtn'
  });
  const view = { nodes, rows: [], onChange };
  bindEvents(view);
  return { load: () => load(view) };
}

function bindEvents(view) {
  const { nodes } = view;
  nodes.rows.addEventListener('input', (event) => {
    const input = event.target.closest('input[data-field]');
    if (!input) return;
    const index = Number(input.closest('[data-index]').dataset.index);
    view.rows = view.rows.map((row, i) => (i === index ? { ...row, [input.dataset.field]: input.value } : row));
  });
  nodes.rows.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action="remove-package"]');
    if (!button) return;
    const index = Number(button.closest('[data-index]').dataset.index);
    view.rows = view.rows.filter((row, i) => i !== index);
    renderRows(view);
  });
  nodes.addBtn.onclick = () => {
    view.rows = [...view.rows, { id: '', name: '', price: '', points: '' }];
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
    body: JSON.stringify({ packages: view.rows.map(({ id, name, price, points }) => ({ id, name, price, points })) })
  });
  apply(view, data);
  showResult(view.nodes.result, '已保存，充值窗口和在线支付都已按新价格生效。', true);
  toast('充值套餐已保存。', { tone: 'success' });
}

function apply(view, { packages, customized }) {
  view.rows = packages.map((item) => ({
    id: item.id, name: item.name, price: formatMoney(item.amountCents), points: String(item.points)
  }));
  renderState(view.nodes.state, customized, { on: '已自定义', off: '默认价格' });
  renderRows(view);
  view.onChange?.(packages);
}

function renderRows(view) {
  const single = view.rows.length <= 1;
  view.nodes.rows.innerHTML = view.rows.map((row, index) => `<div class="package-row" data-index="${index}">
    <label><span class="package-label">名称</span><input data-field="name" value="${escapeHtml(row.name)}" maxlength="20" autocomplete="off" placeholder="例如 入门包"></label>
    <label><span class="package-label">价格（元）</span><input data-field="price" value="${escapeHtml(row.price)}" inputmode="decimal" autocomplete="off" placeholder="9.9"></label>
    <label><span class="package-label">积分</span><input data-field="points" value="${escapeHtml(row.points)}" inputmode="numeric" autocomplete="off" placeholder="10"></label>
    <button type="button" class="text-btn" data-action="remove-package" ${single ? 'disabled' : ''}>删除</button>
  </div>`).join('');
  updateAddButton(view);
}

function updateAddButton(view) {
  view.nodes.addBtn.disabled = view.rows.length >= MAX_PACKAGES;
}
