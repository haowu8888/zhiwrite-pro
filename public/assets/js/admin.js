import { apiDownload, apiRequest } from './api.js';
import {
  renderAudit,
  renderLedger,
  renderOrder,
  renderSummary,
  renderTable,
  renderUser
} from './admin-render.js';

const PAGE_SIZE = 20;

export function createAdminController({ setStatus, refreshBalance }) {
  const state = {
    elements: getAdminElements(),
    pages: { orders: 0, users: 0, ledger: 0 },
    setStatus,
    refreshBalance
  };
  bindAdminEvents(state);
}

function getAdminElements() {
  return {
    dialog: document.getElementById('adminDialog'),
    list: document.getElementById('adminOrders'),
    usersList: document.getElementById('adminUsers'),
    ledgerList: document.getElementById('adminLedger'),
    auditList: document.getElementById('adminAudit'),
    summaryPanel: document.getElementById('adminSummary'),
    emailFilter: document.getElementById('adminOrderEmail'),
    statusFilter: document.getElementById('adminOrderStatus'),
    userEmailFilter: document.getElementById('adminUserEmail'),
    ledgerEmailFilter: document.getElementById('adminLedgerEmail'),
    ledgerTypeFilter: document.getElementById('adminLedgerType'),
    ordersPrev: document.getElementById('adminOrdersPrev'),
    ordersNext: document.getElementById('adminOrdersNext'),
    ordersPage: document.getElementById('adminOrdersPage'),
    usersPrev: document.getElementById('adminUsersPrev'),
    usersNext: document.getElementById('adminUsersNext'),
    usersPage: document.getElementById('adminUsersPage'),
    ledgerPrev: document.getElementById('adminLedgerPrev'),
    ledgerNext: document.getElementById('adminLedgerNext'),
    ledgerPage: document.getElementById('adminLedgerPage')
  };
}

function bindAdminEvents(state) {
  document.getElementById('adminBtn').addEventListener('click', () => openAdmin(state).catch(alertError));
  document.getElementById('closeAdminBtn').addEventListener('click', () => state.elements.dialog.close());
  document.getElementById('adminFilterBtn').addEventListener('click', () => reloadFirstPage(state, 'orders'));
  document.getElementById('adminUserFilterBtn').addEventListener('click', () => reloadFirstPage(state, 'users'));
  document.getElementById('adminLedgerFilterBtn').addEventListener('click', () => reloadFirstPage(state, 'ledger'));
  bindPaginationButtons(state);
  bindExportButtons();
}

async function openAdmin(state) {
  state.elements.dialog.showModal();
  await refreshAdmin(state);
}

async function refreshAdmin(state) {
  await Promise.all([
    loadSummary(state),
    loadOrders(state),
    loadUsers(state),
    loadLedger(state),
    loadAudit(state)
  ]);
}

async function loadSummary({ elements }) {
  const data = await apiRequest('/api/admin/summary');
  elements.summaryPanel.innerHTML = renderSummary(data.summary);
}

async function loadOrders(state) {
  const query = buildOrderQuery(state.elements);
  addPaginationQuery(query, state.pages.orders);
  const data = await apiRequest(`/api/admin/recharge-orders?${query.toString()}`);
  state.elements.list.innerHTML = renderTable({
    headers: ['订单号', '账户', '金额', '状态', '凭证', '操作'],
    rows: data.orders.map(renderOrder)
  }, '暂无充值订单');
  updatePageControls(state.elements, 'orders', data.meta);
  bindActions(state);
}

async function loadUsers(state) {
  const query = buildUserQuery(state.elements);
  addPaginationQuery(query, state.pages.users);
  const data = await apiRequest(`/api/admin/users?${query.toString()}`);
  state.elements.usersList.innerHTML = renderTable({
    headers: ['账户', '角色', '余额', '操作'],
    rows: data.users.map(renderUser)
  }, '暂无用户');
  updatePageControls(state.elements, 'users', data.meta);
  bindActions(state);
}

async function loadLedger(state) {
  const query = buildLedgerQuery(state.elements);
  addPaginationQuery(query, state.pages.ledger);
  const data = await apiRequest(`/api/admin/point-ledger?${query.toString()}`);
  state.elements.ledgerList.innerHTML = renderTable({
    headers: ['账户', '类型', '积分', '余额', '备注'],
    rows: data.items.map(renderLedger)
  }, '暂无流水');
  updatePageControls(state.elements, 'ledger', data.meta);
}

async function loadAudit({ elements }) {
  const data = await apiRequest('/api/admin/audit-logs');
  elements.auditList.innerHTML = data.items.map(renderAudit).join('') || '<p>暂无审计日志</p>';
}

function buildOrderQuery(elements) {
  const query = new URLSearchParams();
  if (elements.emailFilter.value.trim()) query.set('email', elements.emailFilter.value.trim());
  if (elements.statusFilter.value) query.set('status', elements.statusFilter.value);
  return query;
}

function buildUserQuery(elements) {
  const query = new URLSearchParams();
  if (elements.userEmailFilter.value.trim()) {
    query.set('email', elements.userEmailFilter.value.trim());
  }
  return query;
}

function buildLedgerQuery(elements) {
  const query = new URLSearchParams();
  if (elements.ledgerEmailFilter.value.trim()) {
    query.set('email', elements.ledgerEmailFilter.value.trim());
  }
  if (elements.ledgerTypeFilter.value) {
    query.set('type', elements.ledgerTypeFilter.value);
  }
  return query;
}

function addPaginationQuery(query, pageIndex) {
  query.set('limit', String(PAGE_SIZE));
  query.set('offset', String(pageIndex * PAGE_SIZE));
}

function bindPaginationButtons(state) {
  bindPagePair(state, 'orders', loadOrders, state.elements.ordersPrev, state.elements.ordersNext);
  bindPagePair(state, 'users', loadUsers, state.elements.usersPrev, state.elements.usersNext);
  bindPagePair(state, 'ledger', loadLedger, state.elements.ledgerPrev, state.elements.ledgerNext);
}

function bindPagePair(state, key, loader, prev, next) {
  prev.onclick = () => changePage(state, key, -1, loader);
  next.onclick = () => changePage(state, key, 1, loader);
}

function changePage(state, key, delta, loader) {
  state.pages[key] = Math.max(0, state.pages[key] + delta);
  loader(state).catch(alertError);
}

function reloadFirstPage(state, key) {
  state.pages[key] = 0;
  const loaders = { orders: loadOrders, users: loadUsers, ledger: loadLedger };
  loaders[key](state).catch(alertError);
}

function updatePageControls(elements, key, meta) {
  const page = Math.floor(meta.offset / meta.limit) + 1;
  const maxPage = Math.max(1, Math.ceil(meta.total / meta.limit));
  elements[`${key}Page`].textContent = `第 ${page} 页 / 共 ${meta.total} 条`;
  elements[`${key}Prev`].disabled = meta.offset === 0;
  elements[`${key}Next`].disabled = page >= maxPage;
}

function bindActions(state) {
  const buttons = [
    ...state.elements.list.querySelectorAll('button'),
    ...state.elements.usersList.querySelectorAll('button')
  ];
  buttons.forEach((button) => {
    button.onclick = () => handleAction(state, button).catch(alertError);
  });
}

function bindExportButtons() {
  bindDownload('exportOrdersBtn', '/api/admin/exports/recharge-orders.csv', 'recharge-orders.csv');
  bindDownload('exportUsersBtn', '/api/admin/exports/users.csv', 'users.csv');
  bindDownload('exportLedgerBtn', '/api/admin/exports/point-ledger.csv', 'point-ledger.csv');
}

function bindDownload(buttonId, path, filename) {
  document.getElementById(buttonId).onclick = () => {
    apiDownload(path, filename).catch(alertError);
  };
}

async function handleAction(state, button) {
  const id = button.dataset.id;
  if (button.dataset.action === 'approve') await approveOrder(state, id);
  else if (button.dataset.action === 'reject') await rejectOrder(state, id);
  else await adjustUserPoints(state, id);
  await Promise.all([refreshAdmin(state), state.refreshBalance()]);
}

async function approveOrder({ setStatus }, id) {
  if (!confirm('确认审核通过该充值订单？')) return;
  await apiRequest(`/api/admin/recharge-orders/${id}/approve`, { method: 'POST' });
  setStatus('充值订单已通过。');
}

async function rejectOrder({ setStatus }, id) {
  const reason = prompt('请输入拒绝原因');
  if (!reason) return;
  await apiRequest(`/api/admin/recharge-orders/${id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reason })
  });
  setStatus('充值订单已拒绝。');
}

async function adjustUserPoints({ setStatus }, userId) {
  const points = Number(prompt('请输入调整积分，正数增加，负数扣除'));
  if (!Number.isInteger(points) || points === 0) return;
  const reason = prompt('请输入调账原因');
  if (!reason || !confirm(`确认调整 ${points} 积分？`)) return;
  await apiRequest(`/api/admin/users/${userId}/adjust-points`, {
    method: 'POST',
    body: JSON.stringify({ points, reason })
  });
  setStatus('积分调账已完成。');
}

function alertError(err) {
  const suffix = err.requestId ? `\n请求编号：${err.requestId}` : '';
  alert(`${err.message}${suffix}`);
}
