import { apiRequest, escapeHtml, formatMoney } from './api.js';
import { orderStatusLabel, paymentMethodLabel } from './labels.js';
import { showError, toast } from './ui.js';

const POLL_INTERVAL_MS = 3000;

export function createRechargeController({ state, auth, points, redeem, setStatus }) {
  const context = {
    state, auth, points, redeem, setStatus,
    nodes: getRechargeNodes(),
    payment: { configured: false, channels: [] },
    purchaseUrl: '',
    selectedChannel: '',
    orders: [],
    selectedOrderId: null,
    pollTimer: null
  };
  bindRechargeEvents(context);
}

function getRechargeNodes() {
  return {
    dialog: document.getElementById('rechargeDialog'),
    paymentMethodRow: document.getElementById('paymentMethodRow'),
    paymentMethodGroup: document.getElementById('paymentMethodGroup'),
    packageList: document.getElementById('packageList'),
    orderList: document.getElementById('orderList'),
    paymentPanel: document.getElementById('paymentPanel'),
    orderInfo: document.getElementById('orderInfo'),
    openPayLink: document.getElementById('openPayLink'),
    syncOrderBtn: document.getElementById('syncOrderBtn')
  };
}

function bindRechargeEvents(context) {
  const { nodes } = context;
  const onErr = (err) => reportError(context, err);
  document.getElementById('rechargeBtn').addEventListener('click', () => open(context).catch(onErr));
  document.getElementById('closeRechargeBtn').addEventListener('click', () => nodes.dialog.close());
  nodes.dialog.addEventListener('close', () => stopPolling(context));
  nodes.syncOrderBtn.addEventListener('click', () => syncSelectedOrder(context).catch(onErr));
}

async function open(context) {
  if (!context.state.user) return context.auth.open();
  clearSelection(context);
  context.nodes.dialog.showModal();
  const [redeemConfig] = await Promise.all([context.redeem.load(), loadPackages(context)]);
  context.purchaseUrl = redeemConfig.purchaseUrl;
  renderPackages(context);
  await loadOrders(context);
}

async function loadPackages(context) {
  const data = await apiRequest('/api/recharge/packages');
  context.payment = data.payment || { configured: false, channels: [] };
  context.packages = data.packages;
  context.pass = data.pass;
  renderPaymentAvailability(context);
}

function renderPackages(context) {
  if (context.pass) {
    context.nodes.packageList.innerHTML = renderPassShop(context.pass);
    return;
  }
  context.nodes.packageList.innerHTML = context.packages
    .map((item) => renderPackage(item, context))
    .join('');
  context.nodes.packageList.querySelectorAll('button[data-package-id]').forEach((button) => {
    button.onclick = () => createOrder(context, button).catch((err) => reportError(context, err));
  });
}

function renderPaymentAvailability(context) {
  const { nodes, payment } = context;
  const ready = Boolean(payment.configured && payment.channels.length > 0);
  nodes.paymentMethodRow.classList.toggle('hidden', !ready);
  if (!ready) {
    context.selectedChannel = '';
    nodes.paymentMethodGroup.innerHTML = '';
    return;
  }
  if (!payment.channels.includes(context.selectedChannel)) {
    context.selectedChannel = payment.channels[0];
  }
  nodes.paymentMethodGroup.innerHTML = payment.channels.map((channel) => {
    const checked = channel === context.selectedChannel ? 'checked' : '';
    return `<label class="channel-option">
      <input type="radio" name="rechargeChannel" value="${escapeHtml(channel)}" ${checked}>
      <span>${escapeHtml(paymentMethodLabel(channel))}</span>
    </label>`;
  }).join('');
  nodes.paymentMethodGroup.querySelectorAll('input[name="rechargeChannel"]').forEach((input) => {
    input.onchange = () => { context.selectedChannel = input.value; };
  });
}

// 接入通行证后在线购买积分在通行证账号中心，买到的积分直接到智写账户
function renderPassShop(pass) {
  return `<article class="package-card pass-shop">
    <h3>在线购买积分</h3>
    <p>支付宝 / 微信付款在 Haowu 通行证完成，积分自动到账，回到这里刷新即可。</p>
    <a class="primary-btn" href="${escapeHtml(pass.shopUrl)}" target="_blank" rel="noopener noreferrer">去 Haowu 通行证购买</a>
  </article>`;
}

// 在线支付可用时直接下单；否则引导去购买兑换码（没设购买链接就只展示价格）。
function renderPackage(item, { payment, purchaseUrl }) {
  let action = '';
  if (payment.configured) {
    action = `<button class="primary-btn" data-package-id="${escapeHtml(item.id)}">立即支付</button>`;
  } else if (purchaseUrl) {
    action = `<a class="primary-btn" href="${escapeHtml(purchaseUrl)}" target="_blank" rel="noopener noreferrer">去购买兑换码</a>`;
  }
  return `<article class="package-card">
    <h3>${escapeHtml(item.name)}</h3>
    <strong>${item.points} 积分</strong>
    <p>${formatMoney(item.amountCents)} 元</p>
    ${action}
  </article>`;
}

async function createOrder(context, button) {
  if (!context.payment.configured) {
    throw new Error('管理员尚未配置在线支付，暂时无法充值。');
  }
  await withButtonLoading(button, '拉起支付...', async () => {
    const data = await apiRequest('/api/recharge/orders', {
      method: 'POST',
      body: JSON.stringify({
        packageId: button.dataset.packageId,
        paymentMethod: context.selectedChannel
      })
    });
    await loadOrders(context);
    activatePayment(context, data.order, data.payUrl);
  });
}

async function continueOrder(context, orderId, button) {
  await withButtonLoading(button, '获取链接...', async () => {
    const query = context.selectedChannel ? `?paymentMethod=${encodeURIComponent(context.selectedChannel)}` : '';
    const data = await apiRequest(`/api/recharge/orders/${orderId}/pay-url${query}`);
    await loadOrders(context);
    activatePayment(context, data.order, data.payUrl);
  });
}

function activatePayment(context, order, payUrl) {
  context.selectedOrderId = String(order.id);
  context.nodes.paymentPanel.classList.remove('hidden');
  const method = paymentMethodLabel(order.paymentMethod);
  context.nodes.orderInfo.textContent = `订单号：${order.orderNo} · ${formatMoney(order.amountCents)} 元（${order.points} 积分）· ${method}`;
  context.nodes.openPayLink.href = payUrl;
  context.setStatus('已生成支付订单，请在收银台扫码付款，支付后自动到账。');
  window.open(payUrl, '_blank', 'noopener,noreferrer');
  startPolling(context);
}

function clearSelection(context) {
  stopPolling(context);
  context.selectedOrderId = null;
  context.nodes.paymentPanel.classList.add('hidden');
  context.nodes.orderInfo.textContent = '';
  context.nodes.openPayLink.removeAttribute('href');
}

function startPolling(context) {
  stopPolling(context);
  context.pollTimer = setInterval(() => {
    if (!context.nodes.dialog.open || !context.selectedOrderId) {
      stopPolling(context);
      return;
    }
    loadOrders(context).catch(() => {});
  }, POLL_INTERVAL_MS);
}

function stopPolling(context) {
  if (context.pollTimer) {
    clearInterval(context.pollTimer);
    context.pollTimer = null;
  }
}

async function syncSelectedOrder(context) {
  if (!context.selectedOrderId) throw new Error('请先选择待支付订单。');
  await syncOrderById(context, context.selectedOrderId, context.nodes.syncOrderBtn);
}

async function syncOrderById(context, orderId, button) {
  await withButtonLoading(button, '查询中...', async () => {
    const data = await apiRequest(`/api/recharge/orders/${orderId}/sync`, { method: 'POST' });
    await loadOrders(context);
    if (data.synced) {
      clearSelection(context);
      context.setStatus(`充值成功，当前余额 ${data.pointsBalance} 积分。`);
      toast(`订单 ${data.order.orderNo} 已到账，当前余额 ${data.pointsBalance} 积分。`, { tone: 'success' });
      return;
    }
    context.setStatus('暂未收到付款确认，请完成支付后稍候重试。');
    toast('暂未收到付款确认，请完成支付后稍候重试。');
  });
}

function isPayable(order) {
  return order.status === 'pending_payment';
}

function isPaid(order) {
  return order.status === 'paid' || order.status === 'approved';
}

async function loadOrders(context) {
  const data = await apiRequest('/api/recharge/orders');
  context.orders = data.orders;
  context.nodes.orderList.innerHTML = data.orders
    .map((order) => renderOrder(order, context.payment.configured))
    .join('') || (context.payment.configured ? '<p>暂无在线支付订单</p>' : '');
  bindOrderButtons(context);
  reconcileSelectedOrder(context, data.orders);
  await context.points.refreshBalance();
}

function bindOrderButtons(context) {
  context.nodes.orderList.querySelectorAll('[data-action="continue"]').forEach((button) => {
    button.onclick = () => continueOrder(context, button.dataset.orderId, button)
      .catch((err) => reportError(context, err));
  });
  context.nodes.orderList.querySelectorAll('[data-action="sync"]').forEach((button) => {
    button.onclick = () => syncOrderById(context, button.dataset.orderId, button)
      .catch((err) => reportError(context, err));
  });
}

function reconcileSelectedOrder(context, orders) {
  if (!context.selectedOrderId) return;
  const current = orders.find((order) => String(order.id) === context.selectedOrderId);
  if (!current) {
    clearSelection(context);
    return;
  }
  if (isPaid(current)) {
    clearSelection(context);
    context.setStatus(`订单 ${current.orderNo} 支付成功，已到账 ${current.points} 积分。`);
    toast(`订单 ${current.orderNo} 已到账 ${current.points} 积分。`, { tone: 'success' });
    return;
  }
  if (!isPayable(current)) {
    clearSelection(context);
    context.setStatus('当前订单已过期或不可继续支付，请查看最新订单状态。');
  }
}

function renderOrder(order, paymentReady) {
  const actions = isPayable(order) && paymentReady
    ? `<div class="button-row">
        <button class="ghost-btn" data-action="continue" data-order-id="${order.id}">继续支付</button>
        <button class="ghost-btn" data-action="sync" data-order-id="${order.id}">刷新状态</button>
      </div>`
    : '';
  const method = order.paymentMethod && order.paymentMethod !== 'unknown'
    ? ` · ${escapeHtml(paymentMethodLabel(order.paymentMethod))}`
    : '';
  return `<article class="order-card">
    <strong>${escapeHtml(order.orderNo)}</strong>
    <p>${escapeHtml(order.packageName)}，${formatMoney(order.amountCents)} 元 / ${order.points} 积分${method}，${escapeHtml(orderStatusLabel(order.status))}</p>
    ${order.rejectReason ? `<p class="danger">拒绝原因：${escapeHtml(order.rejectReason)}</p>` : ''}
    ${actions}
  </article>`;
}

async function withButtonLoading(button, label, action) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    await action();
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

function reportError({ setStatus }, err) {
  setStatus(err.message);
  showError(err);
}
