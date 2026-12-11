import { apiDownload, apiRequest } from './api.js';
import { runAdminAction } from './admin-actions.js';
import { createAiSettingsController } from './ai-settings.js';
import { createRewriteModesAdminController } from './rewrite-modes-admin.js';
import { createScholarSettingsController } from './scholar-settings.js';
import { showError } from './ui.js';
import { replaceHash } from './views.js';
import {
  renderAnalytics,
  renderAudit,
  renderFailures,
  renderLedger,
  renderSummary,
  renderTable,
  renderUser
} from './admin-render.js';

const PAGE_SIZE = 20;
const DEFAULT_TAB = 'overview';

// 切到分栏时要加载的内容：lists 每次都重新拉；settings 是表单，进入后台后只加载一次，
// 免得来回切分栏冲掉没保存的输入。
const TABS = Object.freeze({
  overview: { lists: [loadSummary] },
  users: { lists: [loadUsers] },
  ledger: { lists: [loadLedger] },
  ai: { settings: ['ai', 'scholar'] },
  modes: { settings: ['modes'] },
  audit: { lists: [loadAudit] }
});

const SETTINGS_LOADERS = Object.freeze({
  ai: (state) => state.aiSettings.load(),
  scholar: (state) => state.scholarSettings.load(),
  modes: (state) => state.rewriteModesAdmin.load()
});

/** 后台页面：左侧分栏切换，当前分栏记在地址栏 #admin/<分栏>。 */
export function createAdminController({ refreshBalance, onAiSettingsChange }) {
  const state = {
    elements: getAdminElements(),
    tab: null,
    loadedSettings: new Set(),
    pages: { users: 0, ledger: 0, audit: 0 },
    rows: { users: new Map() },
    aiSettings: createAiSettingsController({ onChange: onAiSettingsChange }),
    scholarSettings: createScholarSettingsController(),
    rewriteModesAdmin: createRewriteModesAdminController({ onChange: onAiSettingsChange }),
    refreshBalance
  };
  bindAdminEvents(state);
  return {
    show: (tab) => showTab(state, tab || state.tab || DEFAULT_TAB),
    leave: () => leaveAdmin(state)
  };
}

function getAdminElements() {
  return {
    tabs: [...document.querySelectorAll('[role="tab"][data-admin-tab]')],
    panels: [...document.querySelectorAll('[data-admin-panel]')],
    usersList: document.getElementById('adminUsers'),
    ledgerList: document.getElementById('adminLedger'),
    auditList: document.getElementById('adminAudit'),
    summaryPanel: document.getElementById('adminSummary'),
    failuresPanel: document.getElementById('adminFailures'),
    analyticsPanel: document.getElementById('adminAnalytics'),
    userEmailFilter: document.getElementById('adminUserEmail'),
    ledgerEmailFilter: document.getElementById('adminLedgerEmail'),
    ledgerTypeFilter: document.getElementById('adminLedgerType'),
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
  state.elements.tabs.forEach((tab) => {
    tab.addEventListener('click', () => showTab(state, tab.dataset.adminTab));
  });
  document.getElementById('adminUserFilterBtn').addEventListener('click', () => reloadFirstPage(state, 'users'));
  document.getElementById('adminLedgerFilterBtn').addEventListener('click', () => reloadFirstPage(state, 'ledger'));
  bindPaginationButtons(state);
  bindExportButtons(state);
}

function showTab(state, requested) {
  const tab = Object.hasOwn(TABS, requested) ? requested : DEFAULT_TAB;
  state.tab = tab;
  state.elements.tabs.forEach((button) => {
    button.setAttribute('aria-selected', String(button.dataset.adminTab === tab));
  });
  state.elements.panels.forEach((panel) => panel.classList.toggle('hidden', panel.dataset.adminPanel !== tab));
  replaceHash(`admin/${tab}`);
  loadTab(state, tab).catch(showError);
}

async function loadTab(state, tab) {
  const { settings = [], lists = [] } = TABS[tab];
  const pending = settings.filter((key) => !state.loadedSettings.has(key));
  pending.forEach((key) => state.loadedSettings.add(key));
  await Promise.all([
    ...pending.map((key) => SETTINGS_LOADERS[key](state).catch((err) => {
      state.loadedSettings.delete(key);
      throw err;
    })),
    ...lists.map((loader) => loader(state))
  ]);
}

// 离开后台：下次进来重新读取设置。
function leaveAdmin(state) {
  state.loadedSettings.clear();
}

async function loadSummary({ elements }) {
  const [summaryData, analyticsData] = await Promise.all([
    apiRequest('/api/admin/summary'),
    apiRequest('/api/admin/analytics')
  ]);
  elements.summaryPanel.innerHTML = renderSummary(summaryData.summary);
  elements.failuresPanel.innerHTML = renderFailures(summaryData.summary.process.failures);
  elements.analyticsPanel.innerHTML = renderAnalytics(analyticsData.items);
}

async function loadUsers(state) {
  const query = buildUserQuery(state.elements);
  addPaginationQuery(query, state.pages.users);
  const data = await apiRequest(`/api/admin/users?${query.toString()}`);
  state.rows.users = new Map(data.users.map((user) => [String(user.id), user]));
  state.elements.usersList.innerHTML = renderTable({
    headers: ['账户', '角色', '余额', '注册时间', '操作'],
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
    headers: ['时间', '账户', '类型', '积分', '余额', '备注'],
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
  const loaders = { users: loadUsers, ledger: loadLedger };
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
  state.elements.usersList.querySelectorAll('button').forEach((button) => {
    button.onclick = () => handleAction(state, button).catch(showError);
  });
}

// 导出沿用当前筛选条件，导出的就是列表里看到的范围（不分页）。
function bindExportButtons({ elements }) {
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
  if (done) await Promise.all([loadTab(state, state.tab), state.refreshBalance()]);
}
