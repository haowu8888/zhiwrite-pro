import { apiRequest, escapeHtml, formatMoney, saveBlob } from './api.js';
import { renderTable, renderTimeCell } from './admin-render.js';
import { redeemStatusLabel } from './labels.js';
import { renderState, requireNodes, runBusy, showResult } from './settings-form.js';
import { openActionDialog, showError, toast } from './ui.js';

const ENDPOINT = '/api/admin/redeem';
const PAGE_SIZE = 20;

/** 后台「兑换码」分区：购买链接、批量生成（明文只显示一次）、列表与作废。 */
export function createRedeemAdminController() {
  const nodes = requireNodes({
    state: 'redeemAdminState',
    settingsForm: 'redeemSettingsForm',
    purchaseUrl: 'redeemPurchaseUrl',
    settingsResult: 'redeemSettingsResult',
    settingsSaveBtn: 'redeemSettingsSaveBtn',
    generateForm: 'redeemGenerateForm',
    preset: 'redeemPackagePreset',
    points: 'redeemPoints',
    count: 'redeemCount',
    note: 'redeemNote',
    generateResult: 'redeemGenerateResult',
    generateBtn: 'redeemGenerateBtn',
    output: 'redeemOutput',
    outputInfo: 'redeemOutputInfo',
    outputCodes: 'redeemOutputCodes',
    copyBtn: 'redeemCopyBtn',
    downloadBtn: 'redeemDownloadBtn',
    keyword: 'redeemKeyword',
    statusFilter: 'redeemStatusFilter',
    filterBtn: 'redeemFilterBtn',
    list: 'redeemCodes',
    prev: 'redeemPrev',
    next: 'redeemNext',
    page: 'redeemPage'
  });
  const view = { nodes, pageIndex: 0, rows: new Map(), lastBatch: null, packages: [] };
  bindEvents(view);
  return {
    loadSettings: () => loadSettings(view),
    loadCodes: () => loadCodes(view),
    clearOutput: () => clearOutput(view),
    setPackages: (packages) => renderPresets(view, packages)
  };
}

function bindEvents(view) {
  const { nodes } = view;
  nodes.settingsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    runBusy({ buttons: [nodes.settingsSaveBtn], button: nodes.settingsSaveBtn, result: nodes.settingsResult,
      action: () => saveSettings(view) });
  });
  nodes.generateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    runBusy({ buttons: [nodes.generateBtn], button: nodes.generateBtn, result: nodes.generateResult,
      action: () => generate(view) });
  });
  nodes.preset.onchange = () => applyPreset(view);
  nodes.copyBtn.onclick = () => copyCodes(view).catch(showError);
  nodes.downloadBtn.onclick = () => downloadCodes(view);
  nodes.filterBtn.onclick = () => changePage(view, -view.pageIndex);
  nodes.prev.onclick = () => changePage(view, -1);
  nodes.next.onclick = () => changePage(view, 1);
  nodes.list.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action="disable-redeem"]');
    if (button) disableCode(view, button.dataset.id).catch(showError);
  });
}

function renderPresets(view, packages) {
  view.packages = packages;
  view.nodes.preset.innerHTML = '<option value="">自定义积分</option>' + packages.map((item) => (
    `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)} · ${formatMoney(item.amountCents)} 元 / ${item.points} 积分</option>`
  )).join('');
}

// 选套餐只是帮忙填积分和备注，生成时仍以表单里的值为准。
function applyPreset({ nodes, packages }) {
  const item = packages.find((pkg) => pkg.id === nodes.preset.value);
  if (!item) return;
  nodes.points.value = String(item.points);
  nodes.note.value = `${item.name} ${formatMoney(item.amountCents)} 元`;
}

async function loadSettings({ nodes }) {
  const { settings } = await apiRequest(`${ENDPOINT}/settings`);
  renderSettings(nodes, settings);
}

function renderSettings(nodes, settings) {
  nodes.purchaseUrl.value = settings.purchaseUrl;
  renderState(nodes.state, Boolean(settings.purchaseUrl), { on: '已设购买链接', off: '未设购买链接' });
}

async function saveSettings({ nodes }) {
  const { settings } = await apiRequest(`${ENDPOINT}/settings`, {
    method: 'PUT',
    body: JSON.stringify({ purchaseUrl: nodes.purchaseUrl.value.trim() })
  });
  renderSettings(nodes, settings);
  showResult(nodes.settingsResult, settings.purchaseUrl ? '已保存，用户在充值窗口能看到购买入口。' : '已清空购买链接。', true);
}

async function generate(view) {
  const { nodes } = view;
  const batch = await apiRequest(`${ENDPOINT}/codes`, {
    method: 'POST',
    body: JSON.stringify({
      points: Number(nodes.points.value),
      count: Number(nodes.count.value),
      note: nodes.note.value.trim()
    })
  });
  view.lastBatch = batch;
  const note = batch.note ? `「${batch.note}」` : '';
  nodes.outputInfo.textContent = `批次 ${batch.batchNo}${note}：${batch.codes.length} 张，每张 ${batch.points} 积分。`
    + '这些兑换码只显示这一次，离开后台前请复制或下载保存。';
  nodes.outputCodes.value = batch.codes.join('\n');
  nodes.output.classList.remove('hidden');
  showResult(nodes.generateResult, '', true);
  toast(`已生成 ${batch.codes.length} 张兑换码，请立即保存。`, { tone: 'success' });
  view.pageIndex = 0;
  await loadCodes(view);
}

function clearOutput(view) {
  view.lastBatch = null;
  view.nodes.outputCodes.value = '';
  view.nodes.outputInfo.textContent = '';
  view.nodes.output.classList.add('hidden');
}

async function copyCodes({ nodes }) {
  await navigator.clipboard.writeText(nodes.outputCodes.value);
  toast('兑换码已复制。', { tone: 'success' });
}

function downloadCodes({ lastBatch }) {
  if (!lastBatch) return;
  const blob = new Blob([`${lastBatch.codes.join('\r\n')}\r\n`], { type: 'text/plain;charset=utf-8' });
  saveBlob(blob, `redeem-${lastBatch.batchNo}.txt`);
}

async function loadCodes(view) {
  const { nodes } = view;
  const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(view.pageIndex * PAGE_SIZE) });
  if (nodes.keyword.value.trim()) query.set('keyword', nodes.keyword.value.trim());
  if (nodes.statusFilter.value) query.set('status', nodes.statusFilter.value);
  const data = await apiRequest(`${ENDPOINT}/codes?${query.toString()}`);
  view.rows = new Map(data.codes.map((item) => [String(item.id), item]));
  nodes.list.innerHTML = renderTable({
    headers: ['尾号', '积分', '批次', '状态', '兑换账户', '生成时间', '兑换时间', '操作'],
    rows: data.codes.map(renderCodeRow)
  }, '暂无兑换码');
  updatePageControls(nodes, data.meta);
}

function renderCodeRow(item) {
  const batchNo = escapeHtml(item.batchNo);
  const batch = item.batchNote ? `${batchNo}<br><small>${escapeHtml(item.batchNote)}</small>` : batchNo;
  const action = item.status === 'active'
    ? `<button class="ghost-btn" data-action="disable-redeem" data-id="${item.id}">作废</button>`
    : '—';
  return `<tr>
    <td>****${escapeHtml(item.codeHint)}</td>
    <td>${item.points}</td>
    <td>${batch}</td>
    <td>${escapeHtml(redeemStatusLabel(item.status))}</td>
    <td>${escapeHtml(item.redeemedEmail || '—')}</td>
    ${renderTimeCell(item.createdAt)}
    ${renderTimeCell(item.redeemedAt)}
    <td>${action}</td>
  </tr>`;
}

function updatePageControls(nodes, meta) {
  const page = Math.floor(meta.offset / meta.limit) + 1;
  const maxPage = Math.max(1, Math.ceil(meta.total / meta.limit));
  nodes.page.textContent = `第 ${page} 页 / 共 ${meta.total} 条`;
  nodes.prev.disabled = meta.offset === 0;
  nodes.next.disabled = page >= maxPage;
}

function changePage(view, delta) {
  view.pageIndex = Math.max(0, view.pageIndex + delta);
  loadCodes(view).catch(showError);
}

async function disableCode(view, id) {
  const item = view.rows.get(String(id));
  if (!item) throw new Error('列表数据已过期，请刷新后重试。');
  const done = await openActionDialog({
    title: '作废兑换码',
    tone: 'danger',
    details: [
      { label: '兑换码尾号', value: `****${item.codeHint}` },
      { label: '积分', value: `${item.points} 积分` },
      { label: '批次', value: item.batchNote ? `${item.batchNo}（${item.batchNote}）` : item.batchNo }
    ],
    message: '作废后这个兑换码不能再兑换，且无法恢复。适用于退款、泄露或下架的兑换码。',
    submitLabel: '确认作废',
    onSubmit: async () => {
      await apiRequest(`${ENDPOINT}/codes/${item.id}/disable`, { method: 'POST' });
      toast(`兑换码 ****${item.codeHint} 已作废。`, { tone: 'success' });
    }
  });
  if (done) await loadCodes(view);
}
