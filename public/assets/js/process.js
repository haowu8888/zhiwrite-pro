import { apiRequest, escapeHtml } from './api.js';
import { renderDiff } from './diff.js';
import { jobStatusLabel } from './labels.js';
import { showError as showErrorToast, toast } from './ui.js';

export { renderDiff } from './diff.js';

const JOB_POLL_MS = 1000;
const ESTIMATE_DEBOUNCE_MS = 400;

export function createProcessController({ state, auth, points, setStatus }) {
  const nodes = getProcessNodes();
  const viewState = { lastSource: '', lastResult: '', estimateTimer: null };

  bindProcessEvents({ nodes, state, auth, points, setStatus, viewState });
}

function bindProcessEvents(context) {
  const { nodes, setStatus } = context;
  nodes.input.addEventListener('input', () => handleInput(context));
  nodes.startBtn.addEventListener('click', () => start(context).catch((err) => reportError(err, setStatus)));
  document.getElementById('historyBtn').addEventListener('click', () => openHistory(context).catch((err) => reportError(err, setStatus)));
  nodes.closeHistoryBtn.addEventListener('click', () => nodes.historyDialog.close());
  nodes.historyFilterBtn.addEventListener('click', () => renderHistory(context).catch((err) => reportError(err, setStatus)));
  nodes.viewResultBtn.addEventListener('click', () => showOutputView(nodes, context.viewState, 'result'));
  nodes.viewDiffBtn.addEventListener('click', () => showOutputView(nodes, context.viewState, 'diff'));
  nodes.viewSourceBtn.addEventListener('click', () => showOutputView(nodes, context.viewState, 'source'));
}

function handleInput(context) {
  const { nodes } = context;
  nodes.inputCount.textContent = `${nodes.input.value.length} 字`;
  scheduleEstimate(context);
}

async function start(context) {
  const { nodes, state, auth, points, setStatus } = context;
  if (!state.user) return auth.open();
  const text = nodes.input.value.trim();
  if (!text) return toast('请先在原稿栏粘贴要改写的文本。');

  const payload = buildProcessPayload(nodes, text);
  await withButtonLoading(nodes.startBtn, '处理中...', async () => {
    await points.estimate(text);
    setStatus('任务已提交，正在等待 AI 返回。');
    const data = await apiRequest('/api/process/jobs', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    await followJob(context, data.job.id);
    await points.refreshBalance();
  });
}

async function openHistory(context) {
  const { nodes, state, auth } = context;
  if (!state.user) return auth.open();
  nodes.historyDialog.showModal();
  await renderHistory(context);
}

async function renderHistory(context) {
  const { nodes } = context;
  const query = buildHistoryQuery(nodes);
  const data = await apiRequest(`/api/process/history?${query.toString()}`);
  nodes.historyList.innerHTML = data.items.map(renderHistoryItem).join('') || '<p>暂无处理历史</p>';
  bindHistoryActions(context);
}

function bindHistoryActions(context) {
  const { nodes, setStatus } = context;
  nodes.historyList.querySelectorAll('[data-retry-id]').forEach((button) => {
    button.onclick = () => retryHistory(context, button.dataset.retryId).catch((err) => reportError(err, setStatus));
  });
  nodes.historyList.querySelectorAll('[data-copy-output]').forEach((button) => {
    button.onclick = () => navigator.clipboard.writeText(button.dataset.copyOutput || '')
      .then(() => toast('已复制到剪贴板。', { tone: 'success' }))
      .catch(() => toast('复制失败：浏览器没有授予剪贴板权限。', { tone: 'error' }));
  });
}

async function retryHistory(context, jobId) {
  const { setStatus, points } = context;
  const data = await apiRequest(`/api/process/history/${jobId}/retry`, { method: 'POST' });
  restoreRetryInput(context, data.job);
  setStatus('历史任务已重新提交。');
  await followJob(context, data.job.id);
  await points.refreshBalance();
  // 用户可能在等待期间关掉了历史弹窗，只刷新列表，不强行重新弹出。
  if (context.nodes.historyDialog.open) await renderHistory(context);
}

function restoreRetryInput({ nodes, viewState, points }, job) {
  if (typeof job.inputText !== 'string' || !job.inputText.trim()) {
    throw new Error('历史任务缺少原文，请刷新后重试。');
  }
  const options = JSON.parse(job.optionsJson);
  const optionNodes = {
    protect: nodes.protect,
    mode: nodes.rewriteMode,
    tone: nodes.rewriteTone,
    length: nodes.rewriteLength
  };
  for (const [name, node] of Object.entries(optionNodes)) {
    if (typeof options[name] !== 'string') {
      throw new Error('历史任务选项不完整，请刷新后重试。');
    }
    node.value = options[name];
  }
  clearTimeout(viewState.estimateTimer);
  points.invalidateEstimate();
  nodes.input.value = job.inputText;
  nodes.inputCount.textContent = `${job.inputText.length} 字`;
}

/** 边生成边显示；失败时恢复上一次完成的结果。 */
async function followJob(context, jobId) {
  try {
    renderCompletedJob(context, await streamJob(context, jobId));
  } catch (err) {
    const { nodes, viewState } = context;
    showOutputView(nodes, viewState, 'result');
    nodes.outputCount.textContent = `${viewState.lastResult.length} 字`;
    throw err;
  }
}

function streamJob(context, jobId) {
  const { nodes, viewState, setStatus } = context;
  return new Promise((resolve, reject) => {
    const source = new EventSource(`/api/process/jobs/${jobId}/stream`);
    let text = '';
    const render = () => {
      nodes.output.value = text;
      nodes.outputCount.textContent = `${text.length} 字`;
      nodes.output.scrollTop = nodes.output.scrollHeight;
      setStatus(text ? `正在生成，已输出 ${text.length} 字…` : '已提交，等待 AI 开始输出…');
    };
    showOutputView(nodes, viewState, 'result');
    render();
    source.addEventListener('snapshot', (event) => {
      text = JSON.parse(event.data).text;
      render();
    });
    source.addEventListener('delta', (event) => {
      text += JSON.parse(event.data).text;
      render();
    });
    source.addEventListener('done', (event) => {
      source.close();
      resolve(JSON.parse(event.data).job);
    });
    // 流式连接意外中断（网络或代理不支持）时改为轮询，最终结果以服务端任务状态为准。
    source.onerror = () => {
      source.close();
      waitForJob(jobId, setStatus).then(resolve, reject);
    };
  });
}

async function waitForJob(jobId, setStatus) {
  let pollCount = 0;
  while (true) {
    pollCount += 1;
    const data = await apiRequest(`/api/process/jobs/${jobId}`);
    if (data.job.status !== 'processing') return data.job;
    setStatus(`任务处理中...第 ${pollCount} 次检查`);
    await new Promise((resolve) => setTimeout(resolve, JOB_POLL_MS));
  }
}

function renderCompletedJob(context, job) {
  const { nodes, setStatus, viewState } = context;
  if (job.status === 'failed') throw new Error(job.errorMessage || '处理失败');
  viewState.lastSource = job.inputText;
  viewState.lastResult = job.output || '';
  nodes.output.value = viewState.lastResult;
  nodes.outputCount.textContent = `${viewState.lastResult.length} 字`;
  nodes.diffOutput.innerHTML = renderDiff(viewState.lastSource, viewState.lastResult);
  showOutputView(nodes, viewState, 'result');
  setStatus(`处理完成，已扣 ${job.pointsCharged} 积分。${protectWarning(job)}`);
}

function protectWarning(job) {
  const missing = job.missingProtectTerms || [];
  return missing.length ? `注意：结果中缺少保护词「${missing.join('、')}」，请检查后手动修正。` : '';
}

function showOutputView(nodes, viewState, view) {
  const viewButtons = { result: nodes.viewResultBtn, diff: nodes.viewDiffBtn, source: nodes.viewSourceBtn };
  for (const [name, button] of Object.entries(viewButtons)) {
    button.setAttribute('aria-pressed', String(name === view));
  }
  nodes.output.classList.toggle('hidden', view === 'diff');
  nodes.diffOutput.classList.toggle('hidden', view !== 'diff');
  if (view === 'source') nodes.output.value = viewState.lastSource;
  if (view === 'result') nodes.output.value = viewState.lastResult;
}

function scheduleEstimate(context) {
  const { nodes, state, points, viewState, setStatus } = context;
  clearTimeout(viewState.estimateTimer);
  points.invalidateEstimate();
  if (!state.user) return;
  const text = nodes.input.value.trim();
  if (!text) {
    points.estimate(text);
    return;
  }
  viewState.estimateTimer = setTimeout(() => {
    points.estimate(text).catch((err) => reportError(err, setStatus));
  }, ESTIMATE_DEBOUNCE_MS);
}

function reportError(err, setStatus) {
  setStatus(err.message);
  showErrorToast(err);
}

function getProcessNodes() {
  return {
    input: document.getElementById('inputText'),
    output: document.getElementById('outputText'),
    diffOutput: document.getElementById('diffOutput'),
    protect: document.getElementById('protect'),
    rewriteMode: document.getElementById('rewriteMode'),
    rewriteTone: document.getElementById('rewriteTone'),
    rewriteLength: document.getElementById('rewriteLength'),
    historyKeyword: document.getElementById('historyKeyword'),
    historyStatus: document.getElementById('historyStatus'),
    inputCount: document.getElementById('inputCount'),
    outputCount: document.getElementById('outputCount'),
    startBtn: document.getElementById('startBtn'),
    historyDialog: document.getElementById('historyDialog'),
    historyList: document.getElementById('processHistory'),
    closeHistoryBtn: document.getElementById('closeHistoryBtn'),
    historyFilterBtn: document.getElementById('historyFilterBtn'),
    viewResultBtn: document.getElementById('viewResultBtn'),
    viewDiffBtn: document.getElementById('viewDiffBtn'),
    viewSourceBtn: document.getElementById('viewSourceBtn')
  };
}

function buildProcessPayload(nodes, text) {
  return {
    text,
    protect: nodes.protect.value.trim(),
    mode: nodes.rewriteMode.value,
    tone: nodes.rewriteTone.value,
    length: nodes.rewriteLength.value
  };
}

function buildHistoryQuery(nodes) {
  const query = new URLSearchParams();
  if (nodes.historyKeyword.value.trim()) query.set('keyword', nodes.historyKeyword.value.trim());
  if (nodes.historyStatus.value) query.set('status', nodes.historyStatus.value);
  return query;
}

function renderHistoryItem(item) {
  const output = item.output || item.outputPreview || '';
  return `<article class="order-card">
    <strong>${escapeHtml(jobStatusLabel(item.status))}，${item.inputChars} 字，扣 ${item.chargedPoints} 积分</strong>
    <p>输入：${escapeHtml(item.inputPreview || '')}</p>
    <p>输出：${escapeHtml(item.outputPreview || '')}</p>
    ${item.errorMessage ? `<p class="danger">${escapeHtml(item.errorMessage)}</p>` : ''}
    <div class="button-row">
      <button class="ghost-btn" data-retry-id="${item.id}">重新处理</button>
      <button class="ghost-btn" data-copy-output="${escapeHtml(output)}">复制结果</button>
    </div>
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
