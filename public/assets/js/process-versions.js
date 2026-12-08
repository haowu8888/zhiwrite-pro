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

export function renderVersions({ nodes, viewState }) {
  const { versions, active } = viewState;
  nodes.versionTabs.classList.toggle('hidden', versions.length < 2);
  nodes.versionTabs.innerHTML = versions.length < 2 ? '' : versions.map((version, index) => `
    <button type="button" data-version="${index}" data-state="${version.status}" aria-pressed="${index === active}">
      ${escapeHtml(versionTabLabel(version, index))}
    </button>`).join('');
  nodes.refineForm.classList.toggle('hidden', !versions[active]?.job);
}

function versionTabLabel(version, index) {
  const suffix = {
    processing: ' · 生成中',
    failed: ' · 失败',
    succeeded: version.drafts ? ` · 已改 ${version.drafts} 次` : ''
  }[version.status];
  return `版本${index + 1} ${version.label}${suffix}`;
}
