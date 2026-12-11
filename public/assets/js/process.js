import { apiRequest } from './api.js';
import { renderDiff, renderSourceDiff } from './diff.js';
import { createProcessHistory } from './process-history.js';
import {
  batchStatus, completionMessage, getProcessNodes, protectWarning,
  readSavedProtect, refineStatus, renderVersions, restoreRetryInput, writeSavedProtect
} from './process-versions.js';
import { streamJob } from './process-stream.js';
import { renderCustomModeOptions } from './rewrite-mode-options.js';
import { showError as showErrorToast, toast } from './ui.js';

const ESTIMATE_DEBOUNCE_MS = 400;

export function createProcessController({ state, auth, points, setStatus }) {
  const nodes = getProcessNodes();
  // versions：当前这批改稿的各个版本 { jobId, label, text, job, status, error, drafts }，job 是该版本最近一次成功的任务。
  const viewState = {
    lastSource: '', versions: [], active: 0, view: 'result', estimateTimer: null, sourceDiffCollapsed: false
  };
  const reportError = (err) => {
    setStatus(err.message);
    showErrorToast(err);
  };
  const context = { nodes, state, auth, points, setStatus, viewState, reportError };
  if (!nodes.protect.value) nodes.protect.value = readSavedProtect();
  createProcessHistory({ state, auth, reportError, onRetry: (job) => retryJob(context, job) });
  bindProcessEvents(context);
  return {
    renderModes: () => renderCustomModeOptions(nodes.rewriteMode, state.rewriteModes),
    getActiveResult: () => activeResultText(context),
    getExportMeta: () => ({
      text: activeResultText(context),
      modeLabel: nodes.rewriteMode.selectedOptions[0]?.textContent?.trim() || '改写结果',
      versionLabel: viewState.versions[viewState.active]?.label || ''
    })
  };
}

function bindProcessEvents(context) {
  const { nodes, viewState, reportError } = context;
  nodes.input.addEventListener('input', () => handleInput(context));
  nodes.clearInputBtn.addEventListener('click', () => clearInput(context));
  nodes.useOutputBtn.addEventListener('click', () => fillInputWithResult(context));
  nodes.toggleSourceDiffBtn.addEventListener('click', () => {
    viewState.sourceDiffCollapsed = !viewState.sourceDiffCollapsed;
    syncSourceDiffPanel(nodes, viewState, true);
  });
  nodes.versionCount.addEventListener('change', () => scheduleEstimate(context));
  nodes.startBtn.addEventListener('click', () => start(context).catch(reportError));
  nodes.refineForm.addEventListener('submit', (event) => {
    event.preventDefault();
    refine(context).catch(reportError);
  });
  nodes.versionTabs.addEventListener('click', (event) => {
    const button = event.target.closest('[data-version]');
    if (button) selectVersion(context, Number(button.dataset.version));
  });
  for (const [view, button] of Object.entries(nodes.viewButtons)) {
    button.addEventListener('click', () => showOutputView(context, view));
  }
}

function handleInput(context) {
  const { nodes } = context;
  nodes.inputCount.textContent = `${nodes.input.value.length} 字`;
  nodes.clearInputBtn.classList.toggle('hidden', nodes.input.value.length === 0);
  scheduleEstimate(context);
}

function clearInput(context) {
  context.nodes.input.value = '';
  handleInput(context);
  context.nodes.input.focus();
}

function fillInputWithResult(context) {
  const text = activeResultText(context);
  if (!text) return toast('还没有改写结果可以填入。');
  context.nodes.input.value = text;
  handleInput(context);
  context.nodes.input.focus();
  toast('已将当前改稿填入原稿，可继续微调选项后改写。', { tone: 'success' });
}

function activeResultText({ nodes, viewState }) {
  return viewState.versions[viewState.active]?.text || (viewState.view === 'result' ? nodes.output.value : '');
}

async function start(context) {
  const { nodes, state, auth, points, setStatus } = context;
  if (!state.user) return auth.open();
  const text = nodes.input.value.trim();
  if (!text) return toast('请先在原稿栏粘贴要改写的文本。');

  const payload = buildProcessPayload(nodes, text);
  writeSavedProtect(payload.protect);
  await withBusy(context, { button: nodes.startBtn, label: '处理中...' }, async () => {
    await points.estimate(text, payload.versions);
    setStatus('任务已提交，正在等待 AI 返回。');
    const data = await apiRequest('/api/process/jobs', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    await followJobs(context, data.jobs);
    await points.refreshBalance();
  });
}

async function retryJob(context, job) {
  restoreRetryInput(context, job);
  context.setStatus('历史任务已重新提交。');
  await withBusy(context, {}, async () => {
    await followJobs(context, [job]);
    await context.points.refreshBalance();
  });
}

/** 再次改稿：在当前选中的版本上按要求再改，成功后替换该版本；失败时保留原来的版本。 */
async function refine(context) {
  const { nodes, viewState, points, setStatus } = context;
  const version = viewState.versions[viewState.active];
  if (!version?.job) return toast('先生成一版改稿，再提修改要求。');
  const instruction = nodes.refineInput.value.trim();
  if (!instruction) return toast('写一下这次要怎么改，例如：第二段再精简一些。');

  await withBusy(context, { button: nodes.refineBtn, label: '修改中...' }, async () => {
    const data = await apiRequest(`/api/process/jobs/${version.job.id}/refine`, {
      method: 'POST',
      body: JSON.stringify({ instruction })
    });
    const previous = { job: version.job, text: version.text, status: version.status };
    Object.assign(version, { text: '', status: 'processing' });
    startFollowing(context, refineStatus(viewState, version));
    try {
      const job = await followVersion(context, version, data.job.id, refineStatus);
      Object.assign(version, { job, text: job.output || '', status: 'succeeded', drafts: version.drafts + 1 });
      nodes.refineInput.value = '';
      setStatus(`已按要求改好，扣 ${job.pointsCharged} 积分。${protectWarning(job)}`);
    } catch (err) {
      Object.assign(version, previous);
      throw err;
    } finally {
      renderVersions(context);
      showOutputView(context, 'result');
    }
    await points.refreshBalance();
  });
}

/** 几个版本同时生成、各自边生成边显示；全部失败时恢复上一次完成的结果。 */
async function followJobs(context, jobs) {
  const { viewState } = context;
  const previous = { lastSource: viewState.lastSource, versions: viewState.versions, active: viewState.active };
  viewState.versions = jobs.map((job) => ({
    jobId: job.id, label: job.strategyLabel, text: '', job: null, status: 'processing', error: '', drafts: 0
  }));
  viewState.active = 0;
  startFollowing(context, batchStatus(viewState, viewState.versions[0]));
  const results = await Promise.allSettled(viewState.versions.map((version) => followNewVersion(context, version)));
  const failures = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
  if (failures.length === jobs.length) {
    Object.assign(viewState, previous);
  } else if (!viewState.versions[viewState.active].job) {
    viewState.active = viewState.versions.findIndex((version) => version.job);
  }
  renderVersions(context);
  showOutputView(context, 'result');
  if (failures.length === jobs.length) throw failures[0];
  context.setStatus(completionMessage(viewState));
}

async function followNewVersion(context, version) {
  try {
    const job = await followVersion(context, version, version.jobId, batchStatus);
    context.viewState.lastSource = job.inputText;
    Object.assign(version, { job, text: job.output || '', status: 'succeeded' });
  } catch (err) {
    Object.assign(version, { status: 'failed', error: err.message });
    throw err;
  } finally {
    renderVersions(context);
  }
}

/** describe(viewState, version) 生成进行中的状态文字。 */
async function followVersion(context, version, jobId, describe) {
  const { nodes, viewState, setStatus } = context;
  const job = await streamJob(jobId, {
    onText: (text) => {
      version.text = text;
      if (viewState.versions[viewState.active] === version && viewState.view === 'result') {
        nodes.output.value = text;
        nodes.outputCount.textContent = `${text.length} 字`;
        nodes.output.scrollTop = nodes.output.scrollHeight;
      }
      setStatus(describe(viewState, version));
    },
    onPoll: (count) => setStatus(`任务处理中...第 ${count} 次检查`)
  });
  if (job.status === 'failed') throw new Error(job.errorMessage || '处理失败');
  return job;
}

function startFollowing(context, status) {
  renderVersions(context);
  showOutputView(context, 'result');
  context.setStatus(status);
}

function selectVersion(context, index) {
  const { viewState, setStatus } = context;
  const version = viewState.versions[index];
  if (!version) return;
  viewState.active = index;
  renderVersions(context);
  showOutputView(context, viewState.view);
  if (version.status === 'failed') setStatus(`「${version.label}」生成失败：${version.error}`);
  if (version.job) setStatus(`正在查看「${version.label}」。${protectWarning(version.job)}`);
}

function showOutputView({ nodes, viewState }, view) {
  viewState.view = view;
  for (const [name, button] of Object.entries(nodes.viewButtons)) {
    button.setAttribute('aria-pressed', String(name === view));
  }
  const result = viewState.versions[viewState.active]?.text || '';
  const isDiff = view === 'diff';
  nodes.output.classList.toggle('hidden', isDiff);
  nodes.diffOutput.classList.toggle('hidden', !isDiff);
  if (view === 'source') nodes.output.value = viewState.lastSource;
  if (view === 'result') nodes.output.value = result;
  if (isDiff) {
    nodes.sourceDiffOutput.innerHTML = renderSourceDiff(viewState.lastSource, result);
    nodes.diffOutput.innerHTML = renderDiff(viewState.lastSource, result);
  }
  syncSourceDiffPanel(nodes, viewState, isDiff && Boolean(viewState.lastSource || result));
  nodes.outputCount.textContent = `${result.length} 字`;
}

function syncSourceDiffPanel(nodes, viewState, visible) {
  nodes.sourceDiffBox.classList.toggle('hidden', !visible);
  nodes.sourceDiffOutput.classList.toggle('hidden', viewState.sourceDiffCollapsed);
  nodes.toggleSourceDiffBtn.textContent = viewState.sourceDiffCollapsed ? '展开' : '收起';
  nodes.toggleSourceDiffBtn.setAttribute('aria-expanded', String(!viewState.sourceDiffCollapsed));
}

function scheduleEstimate(context) {
  const { nodes, state, points, viewState, reportError } = context;
  clearTimeout(viewState.estimateTimer);
  points.invalidateEstimate();
  if (!state.user) return;
  const text = nodes.input.value.trim();
  if (!text) {
    points.estimate(text);
    return;
  }
  viewState.estimateTimer = setTimeout(() => {
    points.estimate(text, Number(nodes.versionCount.value)).catch(reportError);
  }, ESTIMATE_DEBOUNCE_MS);
}

/** 有任务在跑时禁止再提交或再次改稿；button 是本次点的按钮，显示 label。 */
async function withBusy({ nodes }, { button, label }, action) {
  const original = button?.textContent;
  nodes.startBtn.disabled = true;
  nodes.refineBtn.disabled = true;
  if (button) button.textContent = label;
  try {
    await action();
  } finally {
    nodes.startBtn.disabled = false;
    nodes.refineBtn.disabled = false;
    if (button) button.textContent = original;
  }
}

function buildProcessPayload(nodes, text) {
  return {
    text,
    protect: nodes.protect.value.trim(),
    mode: nodes.rewriteMode.value,
    tone: nodes.rewriteTone.value,
    length: nodes.rewriteLength.value,
    versions: Number(nodes.versionCount.value)
  };
}
