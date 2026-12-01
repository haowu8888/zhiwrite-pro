import { apiRequest, escapeHtml, formatMoney } from './api.js';
import { orderStatusLabel } from './labels.js';
import { showError } from './ui.js';

export function createRechargeController({ state, auth, points, setStatus }) {
  const context = {
    state, auth, points, setStatus,
    nodes: getRechargeNodes(),
    orders: [],
    selectedOrderId: null
  };
  bindRechargeEvents(context);
}

function getRechargeNodes() {
  return {
    dialog: document.getElementById('rechargeDialog'),
    packageList: document.getElementById('packageList'),
    orderList: document.getElementById('orderList'),
    paymentPanel: document.getElementById('paymentPanel'),
    orderInfo: document.getElementById('orderInfo'),
    proofInput: document.getElementById('proofInput'),
    paymentMethod: document.getElementById('paymentMethod'),
    uploadProofBtn: document.getElementById('uploadProofBtn'),
    copyOrderNoBtn: document.getElementById('copyOrderNoBtn')
  };
}

function bindRechargeEvents(context) {
  const { nodes } = context;
  const showError = (err) => reportError(context, err);
  document.getElementById('rechargeBtn').addEventListener('click', () => open(context).catch(showError));
  document.getElementById('closeRechargeBtn').addEventListener('click', () => nodes.dialog.close());
  nodes.uploadProofBtn.addEventListener('click', () => uploadProof(context).catch(showError));
  nodes.copyOrderNoBtn.addEventListener('click', () => copyOrderNo(context).catch(showError));
}

async function open(context) {
  if (!context.state.user) return context.auth.open();
  clearSelection(context);
  context.nodes.dialog.showModal();
  await Promise.all([loadPackages(context), loadOrders(context)]);
}

async function loadPackages(context) {
  const data = await apiRequest('/api/recharge/packages');
  context.nodes.packageList.innerHTML = data.packages.map(renderPackage).join('');
  context.nodes.packageList.querySelectorAll('button').forEach((button) => {
    button.onclick = () => createOrder(context, button).catch((err) => reportError(context, err));
  });
}

function renderPackage(item) {
  return `<article class="package-card">
    <h3>${escapeHtml(item.name)}</h3>
    <strong>${item.points} 积分</strong>
    <p>${formatMoney(item.amountCents)} 元</p>
    <button class="primary-btn" data-package-id="${item.id}">生成订单</button>
  </article>`;
}

async function createOrder(context, button) {
  await withButtonLoading(button, '生成中...', async () => {
    const data = await apiRequest('/api/recharge/orders', {
      method: 'POST',
      body: JSON.stringify({ packageId: button.dataset.packageId })
    });
    await loadOrders(context);
    selectOrder(context, String(data.order.id));
  });
}

async function continueOrder(context, orderId) {
  await loadOrders(context);
  selectOrder(context, orderId);
}

function selectOrder(context, orderId) {
  const order = requirePayableOrder(context, orderId);
  context.selectedOrderId = String(order.id);
  context.nodes.proofInput.value = '';
  context.nodes.paymentPanel.classList.remove('hidden');
  context.nodes.orderInfo.textContent = `订单号：${order.orderNo}，付款时请备注订单号。`;
  context.nodes.copyOrderNoBtn.disabled = false;
  context.setStatus('已选择待支付订单，付款后可上传截图。');
}

function clearSelection(context) {
  context.selectedOrderId = null;
  context.nodes.paymentPanel.classList.add('hidden');
  context.nodes.orderInfo.textContent = '';
  context.nodes.proofInput.value = '';
  context.nodes.copyOrderNoBtn.disabled = true;
}

function isPayable(order) {
  // 过期状态由服务端按服务器时间计算，前端不使用本机时钟决定订单有效期。
  return order.status === 'pending_payment' && !order.hasProof;
}

function requirePayableOrder(context, orderId) {
  const order = context.orders.find((item) => String(item.id) === orderId);
  if (!order || !isPayable(order)) {
    throw new Error('该订单不存在、已过期或不可继续付款，请查看最新订单状态。');
  }
  return order;
}

async function copyOrderNo(context) {
  const order = requirePayableOrder(context, context.selectedOrderId);
  await navigator.clipboard.writeText(order.orderNo);
  context.setStatus('订单号已复制，付款备注别写错。');
}

async function uploadProof(context) {
  const { nodes, selectedOrderId } = context;
  if (!selectedOrderId || nodes.proofInput.files.length === 0) {
    throw new Error('请先选择待支付订单和付款截图。');
  }
  const file = nodes.proofInput.files[0];
  await withButtonLoading(nodes.uploadProofBtn, '上传中...', async () => {
    await loadOrders(context);
    const order = requirePayableOrder(context, selectedOrderId);
    const form = new FormData();
    form.append('proof', file);
    form.append('paymentMethod', nodes.paymentMethod.value);
    await apiRequest(`/api/recharge/orders/${order.id}/proof`, {
      method: 'POST',
      body: form
    });
    clearSelection(context);
    await loadOrders(context);
    context.setStatus('付款截图已上传，等待管理员审核。');
  });
}

async function loadOrders(context) {
  const data = await apiRequest('/api/recharge/orders');
  context.orders = data.orders;
  context.nodes.orderList.innerHTML = data.orders.map(renderOrder).join('') || '<p>暂无充值订单</p>';
  context.nodes.orderList.querySelectorAll('[data-order-id]').forEach((button) => {
    button.onclick = () => continueOrder(context, button.dataset.orderId)
      .catch((err) => reportError(context, err));
  });
  if (context.selectedOrderId && !data.orders.some((order) =>
    String(order.id) === context.selectedOrderId && isPayable(order))) {
    clearSelection(context);
    context.setStatus('当前订单已不可继续付款，请查看最新订单状态。');
  }
  await context.points.refreshBalance();
}

function renderOrder(order) {
  const action = isPayable(order)
    ? `<button class="ghost-btn" data-order-id="${order.id}">继续付款 / 上传截图</button>`
    : '';
  return `<article class="order-card">
    <strong>${escapeHtml(order.orderNo)}</strong>
    <p>${escapeHtml(order.packageName)}，${order.points} 积分，${escapeHtml(orderStatusLabel(order.status))}</p>
    ${order.rejectReason ? `<p class="danger">拒绝原因：${escapeHtml(order.rejectReason)}</p>` : ''}
    ${action}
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
