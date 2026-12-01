import { escapeHtml, formatMoney } from './api.js';

export function renderOrder(order) {
  const proof = order.proofFilePath
    ? `<a href="/api/admin/recharge-orders/${order.id}/proof" target="_blank">查看截图</a>`
    : '未上传截图';
  return `<tr>
    <td>${escapeHtml(order.orderNo)}</td>
    <td>${escapeHtml(order.email)}</td>
    <td>${formatMoney(order.amountCents)} 元 / ${order.points} 积分</td>
    <td>${escapeHtml(order.status)}</td>
    <td>${proof}</td>
    <td><div class="button-row">
      <button class="primary-btn" data-action="approve" data-id="${order.id}">通过</button>
      <button class="ghost-btn" data-action="reject" data-id="${order.id}">拒绝</button>
    </div></td>
  </tr>`;
}

export function renderUser(user) {
  return `<tr>
    <td>${escapeHtml(user.email)}</td>
    <td>${escapeHtml(user.role)}</td>
    <td>${user.pointsBalance} 积分</td>
    <td><button class="ghost-btn" data-action="adjust" data-id="${user.id}">调账</button></td>
  </tr>`;
}

export function renderLedger(item) {
  return `<tr>
    <td>${escapeHtml(item.email)}</td>
    <td>${escapeHtml(item.type)}</td>
    <td>${item.points}</td>
    <td>${item.balanceAfter}</td>
    <td>${escapeHtml(item.note || '')}</td>
  </tr>`;
}

export function renderTable({ headers, rows }, emptyText) {
  if (rows.length === 0) return `<p>${emptyText}</p>`;
  const head = headers.map((item) => `<th scope="col">${escapeHtml(item)}</th>`).join('');
  return `<table class="data-table"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

export function renderAudit(item) {
  return `<article class="order-card">
    <strong>${escapeHtml(item.adminEmail)} · ${escapeHtml(item.action)}</strong>
    <p>${escapeHtml(item.targetType)} #${escapeHtml(item.targetId)}</p>
    <p>${escapeHtml(item.detailJson)}</p>
  </article>`;
}

export function renderSummary(summary) {
  const recharge = summary.recharge.byStatus;
  const process = summary.process.byStatus;
  return [
    renderMetric('用户数', summary.users.total),
    renderMetric('积分池', summary.points.totalBalance),
    renderMetric('待审订单', recharge.proof_uploaded || 0),
    renderMetric('过期订单', recharge.expired || 0),
    renderMetric('AI 成功', process.succeeded || 0),
    renderMetric('AI 成功率', `${Math.round((summary.process.successRate || 0) * 100)}%`),
    renderMetric('平均耗时', `${summary.process.averageDurationMs || 0}ms`),
    renderMetric('消耗积分', summary.process.consumedPoints || 0)
  ].join('');
}

function renderMetric(label, value) {
  const displayValue = typeof value === 'string' ? value : Number(value) || 0;
  return `<article class="metric-card">
    <span>${escapeHtml(label)}</span>
    <strong>${escapeHtml(displayValue)}</strong>
  </article>`;
}
