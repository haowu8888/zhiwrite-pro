import { escapeHtml, formatDateTime } from './api.js';
import { auditActionLabel, ledgerTypeLabel, roleLabel } from './labels.js';

export function renderUser(user) {
  return `<tr>
    <td>${escapeHtml(user.email)}</td>
    <td>${escapeHtml(roleLabel(user.role))}</td>
    <td>${user.pointsBalance} 积分</td>
    ${renderTimeCell(user.createdAt)}
    <td><div class="button-row">
      <button class="ghost-btn" data-action="adjust" data-id="${user.id}">调账</button>
      <button class="ghost-btn" data-action="reset-password" data-id="${user.id}">重置密码</button>
    </div></td>
  </tr>`;
}

export function renderLedger(item) {
  return `<tr>
    ${renderTimeCell(item.createdAt)}
    <td>${escapeHtml(item.email)}</td>
    <td>${escapeHtml(ledgerTypeLabel(item.type))}</td>
    <td>${item.points}</td>
    <td>${item.balanceAfter}</td>
    <td>${escapeHtml(item.note || '')}</td>
  </tr>`;
}

export function renderTimeCell(value) {
  return `<td class="time-cell">${escapeHtml(formatDateTime(value))}</td>`;
}

export function renderTable({ headers, rows }, emptyText) {
  if (rows.length === 0) return `<p>${emptyText}</p>`;
  const head = headers.map((item) => `<th scope="col">${escapeHtml(item)}</th>`).join('');
  return `<table class="data-table"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

export function renderAudit(item) {
  return `<article class="order-card">
    <strong>${escapeHtml(item.adminEmail)} · ${escapeHtml(auditActionLabel(item.action))}</strong>
    <time class="card-time" datetime="${escapeHtml(item.createdAt)}">${escapeHtml(formatDateTime(item.createdAt))}</time>
    <p>${escapeHtml(item.targetType)} #${escapeHtml(item.targetId)}</p>
    <p>${escapeHtml(item.detailJson)}</p>
  </article>`;
}

export function renderSummary(summary) {
  const process = summary.process.byStatus;
  return [
    renderMetric('用户数', summary.users.total),
    renderMetric('积分池', summary.points.totalBalance),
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
