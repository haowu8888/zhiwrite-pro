import { apiRequest, escapeHtml } from './api.js';
import { jobStatusLabel } from './labels.js';
import { toast } from './ui.js';

/** 处理历史弹窗。onRetry(job) 由改写区接管重新提交的任务（恢复原文和选项、跟踪生成）。 */
export function createProcessHistory({ state, auth, onRetry, reportError }) {
  const nodes = {
    dialog: document.getElementById('historyDialog'),
    list: document.getElementById('processHistory'),
    keyword: document.getElementById('historyKeyword'),
    status: document.getElementById('historyStatus')
  };

  document.getElementById('historyBtn').addEventListener('click', () => open().catch(reportError));
  document.getElementById('closeHistoryBtn').addEventListener('click', () => nodes.dialog.close());
  document.getElementById('historyFilterBtn').addEventListener('click', () => render().catch(reportError));

  async function open() {
    if (!state.user) return auth.open();
    nodes.dialog.showModal();
    await render();
  }

  async function render() {
    const query = new URLSearchParams();
    if (nodes.keyword.value.trim()) query.set('keyword', nodes.keyword.value.trim());
    if (nodes.status.value) query.set('status', nodes.status.value);
    const data = await apiRequest(`/api/process/history?${query.toString()}`);
    nodes.list.innerHTML = data.items.map(renderHistoryItem).join('') || '<p>暂无处理历史</p>';
    bindActions();
  }

  function bindActions() {
    nodes.list.querySelectorAll('[data-retry-id]').forEach((button) => {
      button.onclick = () => retry(button.dataset.retryId).catch(reportError);
    });
    nodes.list.querySelectorAll('[data-copy-output]').forEach((button) => {
      button.onclick = () => navigator.clipboard.writeText(button.dataset.copyOutput || '')
        .then(() => toast('已复制到剪贴板。', { tone: 'success' }))
        .catch(() => toast('复制失败：浏览器没有授予剪贴板权限。', { tone: 'error' }));
    });
  }

  async function retry(jobId) {
    const data = await apiRequest(`/api/process/history/${jobId}/retry`, { method: 'POST' });
    await onRetry(data.job);
    // 用户可能在等待期间关掉了历史弹窗，只刷新列表，不强行重新弹出。
    if (nodes.dialog.open) await render();
  }

  return { open };
}

function renderHistoryItem(item) {
  const output = item.output || item.outputPreview || '';
  const kind = item.instruction ? '再次改稿' : item.strategyLabel;
  return `<article class="order-card">
    <strong>${escapeHtml(jobStatusLabel(item.status))}，${item.inputChars} 字，扣 ${item.chargedPoints} 积分${kind ? `（${escapeHtml(kind)}）` : ''}</strong>
    <p>输入：${escapeHtml(item.inputPreview || '')}</p>
    ${item.instruction ? `<p>修改要求：${escapeHtml(item.instruction)}</p>` : ''}
    <p>输出：${escapeHtml(item.outputPreview || '')}</p>
    ${item.errorMessage ? `<p class="danger">${escapeHtml(item.errorMessage)}</p>` : ''}
    <div class="button-row">
      <button class="ghost-btn" data-retry-id="${item.id}">重新处理</button>
      <button class="ghost-btn" data-copy-output="${escapeHtml(output)}">复制结果</button>
    </div>
  </article>`;
}
