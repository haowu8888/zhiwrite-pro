import { apiRequest, buildWordDocument, saveBlob } from './api.js';
import {
  isActivePaper, outlineSummary, paperBlocks, paperFullText, renderDocSection, renderDocument, renderEmptyMain,
  renderNotice, renderOutlineEditor, renderPaperHeader, renderPaperList, renderReferencePicker
} from './paper-render.js';
import { openPaperStream } from './paper-stream.js';
import { requireNodes } from './settings-form.js';
import { openActionDialog, showError, toast } from './ui.js';

const POLL_MS = 2000;
const DEFAULT_SECTION_CHARS = 800;

export function createPaperController({ state, auth, points }) {
  const nodes = requireNodes({
    form: 'paperForm', title: 'paperTitle', discipline: 'paperDiscipline', type: 'paperType',
    chars: 'paperChars', requirements: 'paperRequirements', formError: 'paperFormError',
    createBtn: 'paperCreateBtn', list: 'paperList', refreshBtn: 'paperRefreshBtn', main: 'paperMain'
  });
  const view = {
    papers: [], detail: null, outline: null, pollTimer: null, lastCharged: null, stream: null, liveSection: null
  };
  const ctx = { state, auth, points, nodes, view };

  nodes.form.addEventListener('submit', (event) => {
    event.preventDefault();
    createPaper(ctx).catch((err) => setFormError(nodes, err.message));
  });
  nodes.refreshBtn.addEventListener('click', () => loadList(ctx).catch(showError));
  nodes.list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-paper-id]');
    if (button) selectPaper(ctx, Number(button.dataset.paperId)).catch(showError);
  });
  nodes.main.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (button && !button.disabled) handleAction(ctx, button).catch(showError);
  });
  nodes.main.addEventListener('input', (event) => updateOutlineField(ctx, event.target));

  return {
    async onShow() {
      if (!state.user) {
        resetView(ctx);
        return;
      }
      await loadList(ctx);
    }
  };
}

function setFormError(nodes, message) {
  nodes.formError.textContent = message;
  nodes.formError.classList.toggle('hidden', !message);
}

function resetView({ nodes, view }) {
  clearTimeout(view.pollTimer);
  closeStream(view);
  Object.assign(view, { papers: [], detail: null, outline: null });
  nodes.list.innerHTML = '';
  nodes.main.innerHTML = renderEmptyMain(false);
}

async function loadList(ctx) {
  const { nodes, view } = ctx;
  view.papers = (await apiRequest('/api/papers')).papers;
  nodes.list.innerHTML = renderPaperList(view.papers, view.detail?.paper.id);
  if (!view.detail) nodes.main.innerHTML = renderEmptyMain(true);
}

async function createPaper(ctx) {
  const { state, auth, nodes } = ctx;
  if (!state.user) return auth.open();
  setFormError(nodes, '');
  nodes.createBtn.disabled = true;
  try {
    const detail = await apiRequest('/api/papers', {
      method: 'POST',
      body: JSON.stringify({
        title: nodes.title.value.trim(),
        discipline: nodes.discipline.value.trim(),
        paperType: nodes.type.value,
        targetChars: Number(nodes.chars.value),
        requirements: nodes.requirements.value.trim()
      })
    });
    applyDetail(ctx, detail);
    await loadList(ctx);
  } finally {
    nodes.createBtn.disabled = false;
  }
}

async function selectPaper(ctx, paperId) {
  applyDetail(ctx, await apiRequest(`/api/papers/${paperId}`));
  ctx.nodes.list.innerHTML = renderPaperList(ctx.view.papers, paperId);
}

function applyDetail(ctx, detail) {
  const { view, points } = ctx;
  const switched = view.detail?.paper.id !== detail.paper.id;
  const wasEditing = !switched && view.detail.paper.status === 'outline_ready';
  view.detail = detail;
  // 正在编辑的大纲以本地编辑内容为准，其余情况都从服务端重新载入。
  if (!wasEditing || detail.paper.status !== 'outline_ready') {
    view.outline = detail.sections.map(({ heading, brief, targetChars }) => ({ heading, brief, targetChars }));
  }
  if (view.lastCharged !== null && view.lastCharged !== detail.paper.chargedPoints) points.refreshBalance();
  view.lastCharged = detail.paper.chargedPoints;
  renderMain(ctx);
  syncUpdates(ctx);
}

// 生成大纲时轮询；写正文时用流式实时显示；其余状态不需要更新。
function syncUpdates(ctx) {
  const { view } = ctx;
  const { paper } = view.detail;
  if (view.stream && view.stream.paperId !== paper.id) closeStream(view);
  if (paper.status === 'writing') {
    if (!view.stream) startStream(ctx, paper.id);
    return;
  }
  closeStream(view);
  schedulePoll(ctx);
}

function closeStream(view) {
  view.stream?.close();
  view.stream = null;
  view.liveSection = null;
}

function startStream(ctx, paperId) {
  const { view } = ctx;
  const refresh = () => refreshDetail(ctx, paperId);
  const show = (liveSection) => {
    view.liveSection = liveSection;
    updateLiveSection(ctx);
  };
  const close = openPaperStream(paperId, {
    snapshot: show,
    section: ({ sectionId }) => show({ sectionId, text: '' }),
    delta: ({ sectionId, text }) => {
      if (view.liveSection?.sectionId === sectionId) show({ sectionId, text: view.liveSection.text + text });
    },
    'section-done': refresh,
    end: () => {
      view.stream = null;
      refresh();
    },
    // 流式连接断开（网络或代理不支持）时改为轮询，进度以服务端为准。
    error: () => {
      view.stream = null;
      schedulePoll(ctx);
    }
  });
  view.stream = { paperId, close };
}

function updateLiveSection({ nodes, view }) {
  const { sectionId } = view.liveSection || {};
  const section = view.detail?.sections.find((item) => item.id === sectionId);
  const element = section && nodes.main.querySelector(`[data-section-id="${sectionId}"]`);
  if (element) element.outerHTML = renderDocSection(section, view.liveSection);
}

async function refreshDetail(ctx, paperId) {
  if (ctx.view.detail?.paper.id !== paperId) return;
  try {
    const wasActive = isActivePaper(ctx.view.detail.paper);
    applyDetail(ctx, await apiRequest(`/api/papers/${paperId}`));
    if (wasActive && !isActivePaper(ctx.view.detail.paper)) await loadList(ctx);
  } catch (err) {
    showError(err);
  }
}

function schedulePoll(ctx) {
  const { view } = ctx;
  clearTimeout(view.pollTimer);
  if (!isActivePaper(view.detail.paper)) return;
  const paperId = view.detail.paper.id;
  view.pollTimer = setTimeout(() => refreshDetail(ctx, paperId), POLL_MS);
}

function renderMain({ nodes, view }) {
  const { detail } = view;
  const { paper } = detail;
  const parts = [renderPaperHeader(detail)];
  if (paper.errorMessage && ['paused', 'failed'].includes(paper.status)) parts.push(renderNotice(paper.errorMessage, 'error'));
  if (paper.status === 'outlining') parts.push(renderNotice('AI 正在拟大纲，通常不到一分钟…'));
  if (paper.status === 'outline_ready') {
    parts.push(renderNotice('检查一下大纲：标题、要点、字数都可以改，满意后点「开始写正文」。'));
    parts.push(renderOutlineEditor(view.outline));
    parts.push(renderReferencePicker(detail.references));
  }
  if (['writing', 'paused', 'completed'].includes(paper.status)) parts.push(renderDocument(detail, view.liveSection));
  parts.push(renderToolbar(view));
  nodes.main.innerHTML = parts.join('');
}

function renderToolbar(view) {
  const { paper } = view.detail;
  const buttons = {
    outline_ready: ['<button type="button" class="ghost-btn" data-action="regenerate">重新生成大纲</button>',
      '<button type="button" class="primary-btn" data-action="start">开始写正文</button>'],
    failed: ['<button type="button" class="primary-btn" data-action="regenerate">重新生成大纲</button>'],
    paused: ['<button type="button" class="primary-btn" data-action="start">继续生成</button>'],
    completed: ['<button type="button" class="ghost-btn" data-action="copy">复制全文</button>',
      '<button type="button" class="primary-btn" data-action="export">导出 Word</button>']
  }[paper.status] || [];
  const remove = isActivePaper(paper) ? '' : '<button type="button" class="text-btn paper-delete" data-action="delete">删除</button>';
  const summary = paper.status === 'outline_ready' ? `<span id="outlineSummary" class="paper-meta">${outlineSummary(view.outline)}</span>` : '';
  return `<footer class="paper-toolbar">${remove}${summary}<span class="paper-toolbar-spacer"></span>${buttons.join('')}</footer>`;
}

function updateOutlineField({ view }, target) {
  const row = target.closest('[data-index]');
  if (!row || !target.dataset.field || !view.outline) return;
  const section = view.outline[Number(row.dataset.index)];
  section[target.dataset.field] = target.dataset.field === 'targetChars' ? Number(target.value) : target.value;
  const summary = document.getElementById('outlineSummary');
  if (summary) summary.textContent = outlineSummary(view.outline);
}

async function handleAction(ctx, button) {
  const actions = {
    'add-section': () => editOutline(ctx, (outline) => [...outline, { heading: `新章节 ${outline.length + 1}`, brief: '', targetChars: DEFAULT_SECTION_CHARS }]),
    'remove-section': () => editOutline(ctx, (outline, index) => outline.filter((_, position) => position !== index), button),
    'move-up': () => editOutline(ctx, (outline, index) => swap(outline, index, index - 1), button),
    'move-down': () => editOutline(ctx, (outline, index) => swap(outline, index, index + 1), button),
    regenerate: () => mutate(ctx, 'outline', 'POST'),
    'refresh-references': () => withBusy(button, () => mutate(ctx, 'references', 'POST')),
    'remove-reference': () => mutate(ctx, `references/${button.dataset.referenceId}`, 'DELETE'),
    start: () => startWriting(ctx),
    copy: () => copyText(paperFullText(ctx.view.detail)),
    export: () => exportWord(ctx.view.detail),
    delete: () => deletePaper(ctx)
  };
  await actions[button.dataset.action]();
}

function editOutline(ctx, change, button) {
  const index = button ? Number(button.closest('[data-index]').dataset.index) : -1;
  ctx.view.outline = change(ctx.view.outline, index);
  renderMain(ctx);
}

async function withBusy(button, action) {
  button.disabled = true;
  button.textContent = '检索中...';
  await action();
}

function swap(list, from, to) {
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

async function mutate(ctx, path, method, body) {
  const detail = await apiRequest(`/api/papers/${ctx.view.detail.paper.id}/${path}`, {
    method, body: body ? JSON.stringify(body) : undefined
  });
  applyDetail(ctx, detail);
  return detail;
}

async function startWriting(ctx) {
  if (ctx.view.detail.paper.status === 'outline_ready') {
    await mutate(ctx, 'outline', 'PUT', { sections: ctx.view.outline });
  }
  await mutate(ctx, 'write', 'POST');
  await loadList(ctx);
  toast('开始写正文了，可以先去做别的，写完的章节会陆续出现。', { tone: 'success' });
}

async function copyText(text) {
  await navigator.clipboard.writeText(text);
  toast('全文已复制到剪贴板。', { tone: 'success' });
}

function exportWord(detail) {
  const doc = paperBlocks(detail);
  saveBlob(new Blob([buildWordDocument(doc)], { type: 'application/msword' }), `${detail.paper.title}.doc`);
}

async function deletePaper(ctx) {
  const { paper } = ctx.view.detail;
  const deleted = await openActionDialog({
    title: '删除论文',
    tone: 'danger',
    message: `删除《${paper.title}》后不能恢复，已扣的积分不会退回。`,
    submitLabel: '确认删除',
    onSubmit: () => apiRequest(`/api/papers/${paper.id}`, { method: 'DELETE' })
  });
  if (!deleted) return;
  ctx.view.detail = null;
  await loadList(ctx);
  toast('论文已删除。');
}
