import { apiDownload, apiRequest } from './api.js';
import { runAdminAction } from './admin-actions.js';
import { createAiSettingsController } from './ai-settings.js';
import { createPaymentSettingsController } from './payment-settings.js';
import { createRedeemAdminController } from './redeem-admin.js';
import { createPackagesAdminController } from './packages-admin.js';
import { createScholarSettingsController } from './scholar-settings.js';
import { showError } from './ui.js';
import {
  renderAudit,
  renderLedger,
  renderOrder,
  renderSummary,
  renderTable,
  renderUser
} from './admin-render.js';

const PAGE_SIZE = 20;

export function createAdminController({ refreshBalance, onAiSettingsChange }) {
  const state = {
    elements: getAdminElements(),
    pages: { orders: 0, users: 0, ledger: 0, audit: 0 },
    rows: { orders: new Map(), users: new Map() },
    aiSettings: createAiSettingsController({ onChange: onAiSettingsChange }),
    scholarSettings: createScholarSettingsController(),
    paymentSettings: createPaymentSettingsController({ onChange: onAiSettingsChange }),
    redeemAdmin: createRedeemAdminController(),
    refreshBalance
  };
  state.packagesAdmin = createPackagesAdminController({ onChange: state.redeemAdmin.setPackages });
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
    ledgerPage: document.getElementById('adminLedgerPage'),
    auditPrev: document.getElementById('adminAuditPrev'),
    auditNext: document.getElementById('adminAuditNext'),
    auditPage: document.getElementById('adminAuditPage')
  };
}

function bindAdminEvents(state) {
  document.getElementById('adminBtn').addEventListener('click', () => openAdmin(state).catch(showError));
  document.getElementById('closeAdminBtn').addEventListener('click', () => state.elements.dialog.close());
  document.getElementById('adminFilterBtn').addEventListener('click', () => reloadFirstPage(state, 'orders'));
  document.getElementById('adminUserFilterBtn').addEventListener('click', () => reloadFirstPage(state, 'users'));
  document.getElementById('adminLedgerFilterBtn').addEventListener('click', () => reloadFirstPage(state, 'ledger'));
  bindPaginationButtons(state);
  bindExportButtons(state);
}

async function openAdmin(state) {
  state.elements.dialog.showModal();
  await Promise.all([
    state.aiSettings.load(),
    state.scholarSettings.load(),
    state.paymentSettings.load(),
    state.redeemAdmin.load(),
    state.packagesAdmin.load(),
    refreshAdmin(state)
  ]);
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
  state.rows.orders = new Map(data.orders.map((order) => [String(order.id), order]));
  state.elements.list.innerHTML = renderTable({
    headers: ['订单号', '账户', '金额', '方式', '状态', '交易号'],
    rows: data.orders.map(renderOrder)
  }, '暂无充值订单');
  updatePageControls(state.elements, 'orders', data.meta);
  bindActions(state);
}

async function loadUsers(state) {
  const query = buildUserQuery(state.elements);
  addPaginationQuery(query, state.pages.users);
  const data = await apiRequest(`/api/admin/users?${query.toString()}`);
  state.rows.users = new Map(data.users.map((user) => [String(user.id), user]));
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

async function loadAudit(state) {
  const query = new URLSearchParams();
  addPaginationQuery(query, state.pages.audit);
  const data = await apiRequest(`/api/admin/audit-logs?${query.toString()}`);
  state.elements.auditList.innerHTML = data.items.map(renderAudit).join('') || '<p>暂无审计日志</p>';
  updatePageControls(state.elements, 'audit', data.meta);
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
  bindPagePair(state, 'audit', loadAudit, state.elements.auditPrev, state.elements.auditNext);
}

function bindPagePair(state, key, loader, prev, next) {
  prev.onclick = () => changePage(state, key, -1, loader);
  next.onclick = () => changePage(state, key, 1, loader);
}

function changePage(state, key, delta, loader) {
  state.pages[key] = Math.max(0, state.pages[key] + delta);
  loader(state).catch(showError);
}

function reloadFirstPage(state, key) {
  state.pages[key] = 0;
  const loaders = { orders: loadOrders, users: loadUsers, ledger: loadLedger };
  loaders[key](state).catch(showError);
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
    button.onclick = () => handleAction(state, button).catch(showError);
  });
}

// 导出沿用当前筛选条件，导出的就是列表里看到的范围（不分页）。
function bindExportButtons({ elements }) {
  bindDownload('exportOrdersBtn', 'recharge-orders.csv', () => buildOrderQuery(elements));
  bindDownload('exportUsersBtn', 'users.csv', () => buildUserQuery(elements));
  bindDownload('exportLedgerBtn', 'point-ledger.csv', () => buildLedgerQuery(elements));
}

function bindDownload(buttonId, filename, buildQuery) {
  document.getElementById(buttonId).onclick = () => {
    apiDownload(`/api/admin/exports/${filename}?${buildQuery().toString()}`, filename).catch(showError);
  };
}

async function handleAction(state, button) {
  const done = await runAdminAction(state, button.dataset.action, button.dataset.id);
  if (done) await Promise.all([refreshAdmin(state), state.refreshBalance()]);
}
