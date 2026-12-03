import { escapeHtml } from './api.js';
import { paperStatusLabel, paperTypeLabel } from './labels.js';

// 与服务端 pricing.js 一致，只用于展示预计积分，实际扣分以服务端为准。
export const CHARS_PER_POINT = 1000;
const ACTIVE_STATUSES = new Set(['outlining', 'writing']);
const MISSING_NOTE = '正文中标「[待补充文献]」的地方还需要你补充真实文献，可以用这些关键词到知网、万方、维普、Google Scholar 检索：';

export const isActivePaper = (paper) => ACTIVE_STATUSES.has(paper.status);

export function renderPaperList(papers, selectedId) {
  if (papers.length === 0) return '<li class="paper-list-empty">还没有论文</li>';
  return papers.map((paper) => `<li>
    <button type="button" class="paper-list-item${paper.id === selectedId ? ' is-selected' : ''}" data-paper-id="${paper.id}">
      <span class="paper-list-title">${escapeHtml(paper.title)}</span>
      <span class="paper-list-meta">
        <span class="paper-status status-${escapeHtml(paper.status)}">${escapeHtml(paperStatusLabel(paper.status))}</span>
        ${paper.writtenChars ? `已写 ${paper.writtenChars} 字` : `目标 ${paper.targetChars} 字`}
      </span>
    </button>
  </li>`).join('');
}

export function renderEmptyMain(loggedIn) {
  return `<div class="paper-empty">
    <h2>${loggedIn ? '从一个题目开始' : '登录后就能写论文'}</h2>
    <p>${loggedIn
    ? '在左边填写题目和要求，先生成大纲。大纲可以随意修改，确认后再逐章写正文。'
    : '写论文需要账号和积分。点右上角「登录 / 注册」，新用户送 2 积分。'}</p>
  </div>`;
}

export function renderPaperHeader({ paper, sections, estimate }) {
  const done = sections.filter((section) => section.status === 'done').length;
  const progress = sections.length && paper.status !== 'outline_ready' ? `，已完成 ${done}/${sections.length} 章` : '';
  return `<header class="paper-head">
    <div>
      <h2>${escapeHtml(paper.title)}</h2>
      <p class="paper-meta">${escapeHtml(paperTypeLabel(paper.paperType))}，${escapeHtml(paper.discipline)}，目标 ${paper.targetChars} 字${progress}</p>
    </div>
    <div class="paper-head-side">
      <span class="paper-status status-${escapeHtml(paper.status)}">${escapeHtml(paperStatusLabel(paper.status))}</span>
      <span class="paper-meta">已写 ${paper.writtenChars} 字，已扣 ${paper.chargedPoints} 积分${estimate.remainingPoints ? `，剩余预计 ${estimate.remainingPoints} 积分` : ''}</span>
    </div>
  </header>`;
}

export function renderNotice(message, tone = 'info') {
  return `<p class="paper-notice notice-${tone}" role="${tone === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>`;
}

export function renderOutlineEditor(outline) {
  const rows = outline.map((section, index) => `<li class="outline-row" data-index="${index}">
    <span class="outline-index">${index + 1}</span>
    <div class="outline-fields">
      <input class="outline-heading" data-field="heading" value="${escapeHtml(section.heading)}" aria-label="第 ${index + 1} 章标题" maxlength="60">
      <textarea class="outline-brief" data-field="brief" rows="2" aria-label="第 ${index + 1} 章要点" maxlength="500">${escapeHtml(section.brief)}</textarea>
    </div>
    <label class="outline-chars">约
      <input data-field="targetChars" type="number" inputmode="numeric" min="300" max="4000" step="50" value="${section.targetChars}" aria-label="第 ${index + 1} 章字数">字
    </label>
    <div class="outline-actions">
      <button type="button" class="text-btn" data-action="move-up" aria-label="上移"${index === 0 ? ' disabled' : ''}>↑</button>
      <button type="button" class="text-btn" data-action="move-down" aria-label="下移"${index === outline.length - 1 ? ' disabled' : ''}>↓</button>
      <button type="button" class="text-btn" data-action="remove-section" aria-label="删除这一章">删除</button>
    </div>
  </li>`).join('');
  return `<ol class="outline-list">${rows}</ol>
    <button type="button" class="ghost-btn outline-add" data-action="add-section">添加章节</button>`;
}

export function outlineSummary(outline) {
  const chars = outline.reduce((sum, section) => sum + (Number(section.targetChars) || 0), 0);
  return `共 ${outline.length} 章，计划 ${chars} 字，预计扣 ${Math.ceil(chars / CHARS_PER_POINT)} 积分`;
}

/** 大纲阶段的候选文献：来自 OpenAlex 的真实文献，可移除、可重新检索。 */
export function renderReferencePicker(references) {
  const items = references.items.map((item) => `<li class="ref-item">
    <div><p class="ref-text">${escapeHtml(item.formatted)}</p>
      <details><summary>摘要</summary><p class="ref-abstract">${escapeHtml(item.abstract)}</p></details></div>
    <button type="button" class="text-btn" data-action="remove-reference" data-reference-id="${item.id}">移除</button>
  </li>`).join('');
  return `<section class="ref-panel">
    <div class="ref-head">
      <h3>参考文献 <span class="paper-meta">${references.items.length} 篇，来自 OpenAlex 学术数据库</span></h3>
      <button type="button" class="ghost-btn" data-action="refresh-references">重新检索</button>
    </div>
    <p class="paper-meta">正文只会引用这些真实文献，并按摘要内容引用。不相关的可以移除；写完后只列出实际引用到的文献。</p>
    ${references.error ? `<p class="ref-error">${escapeHtml(references.error)}</p>` : ''}
    ${items ? `<ol class="ref-list">${items}</ol>` : ''}
  </section>`;
}

export function renderDocument({ paper, sections, references }, liveSection = null) {
  const body = sections.map((section) => renderDocSection(section, liveSection)).join('');
  return `<article class="paper-doc"><h2 class="doc-title">${escapeHtml(paper.title)}</h2>${body}${renderDocReferences(paper, references, sections)}</article>`;
}

export function renderDocSection(section, liveSection = null) {
  const live = liveSection?.sectionId === section.id && section.status !== 'done' ? liveSection.text : '';
  const placeholder = section.status === 'writing' || live ? '正在写这一章…' : '待生成';
  const content = section.status === 'done'
    ? paragraphs(section.content)
    : `${paragraphs(live)}<p class="doc-placeholder">${live ? '<span class="doc-caret"></span>' : placeholder}</p>`;
  return `<section class="doc-section doc-${live ? 'writing' : section.status}" data-section-id="${section.id}">
    <h3>${escapeHtml(section.heading)}</h3>${content}
  </section>`;
}

function renderDocReferences(paper, references, sections) {
  if (paper.status === 'completed') {
    const list = references.final.map((line) => `<p class="ref-line">${escapeHtml(line)}</p>`).join('');
    const missing = !list || sections.some((section) => String(section.content).includes('[待补充文献]'));
    return `<section class="doc-section doc-references"><h3>参考文献</h3>${list || '<p>正文没有引用到检索出的文献。</p>'}${missing ? missingNote(paper) : ''}</section>`;
  }
  if (!references.items.length) return '';
  const candidates = references.items.map((item) => `<p class="ref-line">${escapeHtml(item.formatted)}</p>`).join('');
  return `<section class="doc-section doc-references"><h3>候选参考文献</h3>
    <p class="paper-meta">写作中正文的 [n] 对应这里的编号；写完后会按引用顺序重新编号，只保留实际引用的文献。</p>${candidates}</section>`;
}

function missingNote(paper) {
  return `<p class="ref-missing">${escapeHtml(MISSING_NOTE)}</p>
    <p class="doc-keywords">${paper.searchKeywords.map((keyword) => `<span>${escapeHtml(keyword)}</span>`).join('')}</p>`;
}

function paragraphs(text) {
  return String(text || '').split(/\n\s*\n|\n/).filter((line) => line.trim())
    .map((line) => `<p>${escapeHtml(line.trim())}</p>`).join('');
}

/** 纯文本全文，用于复制。 */
export function paperFullText(detail) {
  const { title, blocks } = paperBlocks(detail);
  return [title, ...blocks.map((block) => `${block.heading}\n\n${block.text}`)].join('\n\n');
}

/** 导出 Word 用的结构：标题 + 各章（标题、正文）+ 参考文献。 */
export function paperBlocks({ paper, sections, references }) {
  const blocks = sections.filter((section) => section.status === 'done')
    .map((section) => ({ heading: section.heading, text: section.content }));
  if (paper.status === 'completed' && references.final.length) {
    blocks.push({ heading: '参考文献', text: references.final.join('\n') });
  }
  return { title: paper.title, blocks };
}
