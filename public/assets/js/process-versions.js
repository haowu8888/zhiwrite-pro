import { escapeHtml } from './api.js';

/** 改写区多版本的标签和状态文字。viewState.versions 见 process.js。 */

export function batchStatus(viewState, version) {
  const { versions } = viewState;
  if (versions.length === 1) {
    return version.text ? `正在生成，已输出 ${version.text.length} 字…` : '已提交，等待 AI 开始输出…';
  }
  const finished = versions.filter((item) => item.status !== 'processing').length;
  const total = versions.reduce((sum, item) => sum + item.text.length, 0);
  return `正在同时生成 ${versions.length} 个版本（已完成 ${finished} 个），共输出 ${total} 字…`;
}

export function refineStatus(_viewState, version) {
  return version.text ? `正在按要求修改，已输出 ${version.text.length} 字…` : '已提交修改要求，等待 AI 开始输出…';
}

export function completionMessage(viewState) {
  const { versions } = viewState;
  const done = versions.filter((version) => version.job);
  const charged = done.reduce((sum, version) => sum + version.job.pointsCharged, 0);
  const warning = protectWarning(versions[viewState.active].job);
  if (versions.length === 1) return `处理完成，已扣 ${charged} 积分。${warning}`;
  const failed = versions.filter((version) => version.status === 'failed')
    .map((version) => `「${version.label}」失败：${version.error}。`);
  return `${done.length} 个版本已生成，共扣 ${charged} 积分，点上方标签切换查看。${failed.join('')}${warning}`;
}

export function protectWarning(job) {
  const missing = job?.missingProtectTerms || [];
  return missing.length ? `注意：结果中缺少保护词「${missing.join('、')}」，请检查后手动修正。` : '';
}

export function renderProtectAlert(node, job) {
  const missing = job?.missingProtectTerms || [];
  node.textContent = missing.length ? `未保留保护词：${missing.join('、')}，请核对并手动补回。` : '';
  node.classList.toggle('hidden', missing.length === 0);
}

export function renderVersions({ nodes, viewState }) {
  const { versions, active } = viewState;
  const activeVersion = versions[active];
  nodes.versionTabs.classList.toggle('hidden', versions.length < 2);
  nodes.versionTabs.innerHTML = versions.length < 2 ? '' : versions.map((version, index) => `
    <button type="button" data-version="${index}" data-state="${version.status}" aria-pressed="${index === active}">
      ${escapeHtml(versionTabLabel(version, index))}
    </button>`).join('');
  nodes.refineForm.classList.toggle('hidden', !activeVersion?.job);
  nodes.useOutputBtn.classList.toggle('hidden', !activeVersion?.text);
  renderProtectAlert(nodes.protectAlert, activeVersion?.job);
}

function versionTabLabel(version, index) {
  const suffix = {
    processing: ' · 生成中',
    failed: ' · 失败',
    succeeded: version.drafts ? ` · 已改 ${version.drafts} 次` : ''
  }[version.status];
  return `版本${index + 1} ${version.label}${suffix}`;
}

const PROTECT_STORAGE_KEY = 'zhiwrite_protect_terms';

export function readSavedProtect() {
  try {
    return localStorage.getItem(PROTECT_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function writeSavedProtect(value) {
  try {
    if (value) localStorage.setItem(PROTECT_STORAGE_KEY, value);
    else localStorage.removeItem(PROTECT_STORAGE_KEY);
  } catch {
    // 隐私模式或禁用存储时忽略持久化
  }
}

export function getProcessNodes() {
  return {
    input: document.getElementById('inputText'),
    output: document.getElementById('outputText'),
    sourceDiffBox: document.getElementById('sourceDiffBox'),
    sourceDiffOutput: document.getElementById('sourceDiffOutput'),
    toggleSourceDiffBtn: document.getElementById('toggleSourceDiffBtn'),
    diffOutput: document.getElementById('diffOutput'),
    protect: document.getElementById('protect'),
    protectAlert: document.getElementById('protectAlert'),
    rewriteMode: document.getElementById('rewriteMode'),
    rewriteTone: document.getElementById('rewriteTone'),
    rewriteLength: document.getElementById('rewriteLength'),
    versionCount: document.getElementById('rewriteVersions'),
    versionTabs: document.getElementById('versionTabs'),
    refineForm: document.getElementById('refineForm'),
    refineInput: document.getElementById('refineInput'),
    refineBtn: document.getElementById('refineBtn'),
    clearInputBtn: document.getElementById('clearInputBtn'),
    useOutputBtn: document.getElementById('useOutputBtn'),
    inputCount: document.getElementById('inputCount'),
    outputCount: document.getElementById('outputCount'),
    startBtn: document.getElementById('startBtn'),
    viewButtons: {
      result: document.getElementById('viewResultBtn'),
      diff: document.getElementById('viewDiffBtn'),
      source: document.getElementById('viewSourceBtn')
    }
  };
}

export function restoreRetryInput({ nodes, viewState, points }, job) {
  if (typeof job.inputText !== 'string' || !job.inputText.trim()) {
    throw new Error('历史任务缺少原文，请刷新后重试。');
  }
  const options = JSON.parse(job.optionsJson);
  if (![...nodes.rewriteMode.options].some((option) => option.value === options.mode)) {
    throw new Error('这条历史用的改写模式已被管理员删除，请换一个模式重新处理。');
  }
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
  nodes.clearInputBtn.classList.toggle('hidden', job.inputText.length === 0);
}
