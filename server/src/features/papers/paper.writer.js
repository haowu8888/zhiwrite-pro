import { runTransaction } from '../../db/transaction.js';
import { conflict } from '../../shared/errors.js';
import { logError, redactLogText } from '../../shared/logger.js';
import { pointsForChars } from '../points/pricing.js';
import { buildOutlineMessages, buildSectionMessages, parseOutline, SECTION_TEMPERATURE } from './paper.prompts.js';
import { paperProfile } from './paper.types.js';
import { renumberCitations } from '../references/citations.js';
import { listReferences, saveCitedOrder } from '../references/references.repository.js';
import {
  addWrittenChars, findPaper, findPaperOwner, listSections, markSection,
  replaceSections, saveKeywords, saveSectionContent, transitionPaper
} from './paper.repository.js';

/** 论文的后台任务：生成大纲、逐章写作。任务在进程内执行，重启后由 recoverInterruptedPapers 收尾。 */
export function createPaperWriter({
  db, callChat, pointsService, findReferences, live, logger, sensitiveValues, topUpHint
}) {
  if (!topUpHint) throw new Error('缺少 topUpHint，积分不足时无法提示用户去哪补充');
  const pending = new Set();

  function track(paperId, task) {
    pending.add(task);
    task.catch((err) => logError({ logger, err, event: 'paper_task_failed', sensitiveValues, context: { paperId } }))
      .finally(() => pending.delete(task));
  }

  function safeMessage(err) {
    return redactLogText(err.message, sensitiveValues);
  }

  async function generateOutline({ paperId, paper, settings }) {
    try {
      const outline = parseOutline(await callChat(settings, buildOutlineMessages(paper)), paper.targetChars);
      runTransaction(db, () => {
        replaceSections(db, { paperId, sections: outline.sections });
        saveKeywords(db, { paperId, keywords: outline.searchKeywords });
      });
      await findReferences({
        paperId, title: paper.title, keywords: outline.searchKeywords, limits: paperProfile(paper.paperType).references
      });
      if (!transitionPaper(db, { paperId, from: ['outlining'], to: 'outline_ready' })) {
        throw conflict('论文状态已改变');
      }
    } catch (err) {
      transitionPaper(db, { paperId, from: ['outlining'], to: 'failed', errorMessage: safeMessage(err) });
      throw err;
    }
  }

  async function writeAll({ paperId, settings }) {
    const userId = findPaperOwner(db, paperId);
    const references = listReferences(db, paperId);
    live.open(paperId);
    try {
      for (;;) {
        const sections = listSections(db, paperId);
        const index = sections.findIndex((section) => section.status !== 'done');
        if (index < 0) {
          complete({ paperId, sections, references });
          return;
        }
        const written = await writeSection({ userId, paperId, sections, index, settings, references });
        if (!written) return;
      }
    } finally {
      live.close(paperId);
    }
  }

  // 全部写完后按首次引用顺序给文献重新编号，正文里的 [n] 同步改写。
  function complete({ paperId, sections, references }) {
    const { contents, order } = renumberCitations(sections.map((section) => section.content), references.length);
    runTransaction(db, () => {
      sections.forEach((section, index) => saveSectionContent(db, { sectionId: section.id, content: contents[index] }));
      saveCitedOrder(db, { paperId, order });
      transitionPaper(db, { paperId, from: ['writing'], to: 'completed' });
    });
  }

  async function writeSection({ userId, paperId, sections, index, settings, references }) {
    const paper = findPaper(db, { userId, paperId });
    const section = sections[index];
    const needed = pointsForChars(paper.writtenChars + section.targetChars) - paper.chargedPoints;
    if (pointsService.getBalance(userId) < needed) {
      pause(paperId, `积分不足：写第 ${index + 1} 章预计还需 ${needed} 积分，${topUpHint}后点「继续生成」`);
      return false;
    }
    markSection(db, { sectionId: section.id, status: 'writing' });
    live.beginSection(paperId, section.id);
    try {
      const raw = await callChat(settings, buildSectionMessages({
        paper, sections, index, references, previousTail: sections[index - 1]?.content || ''
      }), { temperature: SECTION_TEMPERATURE, onDelta: (delta) => live.append(paperId, delta) });
      await chargeAndSave({ userId, paper, section, index, content: stripHeading(raw, section.heading) });
      live.endSection(paperId, section.id);
      return true;
    } catch (err) {
      markSection(db, { sectionId: section.id, status: 'pending' });
      pause(paperId, `第 ${index + 1} 章生成失败：${safeMessage(err)}`);
      throw err;
    }
  }

  // 按累计字数计费：本章写完后补扣「累计应扣 - 已扣」的差额，避免每章单独向上取整多扣。
  // 同一篇论文按章节顺序写，paper 里的累计字数和已扣积分在写本章期间不会变。
  function chargeAndSave({ userId, paper, section, index, content }) {
    const delta = Math.max(pointsForChars(paper.writtenChars + content.length) - paper.chargedPoints, 0);
    return pointsService.charge({
      userId, points: delta, relatedId: `paper:${paper.id}`,
      note: `写论文《${paper.title}》第 ${index + 1} 章 ${content.length} 字`
    }, () => {
      saveSectionContent(db, { sectionId: section.id, content });
      addWrittenChars(db, { paperId: paper.id, chars: content.length, points: delta });
    });
  }

  function pause(paperId, message) {
    transitionPaper(db, { paperId, from: ['writing'], to: 'paused', errorMessage: message });
  }

  return {
    startOutline(input) { track(input.paperId, generateOutline(input)); },
    startWriting(input) { track(input.paperId, writeAll(input)); },
    async waitForIdle() { await Promise.allSettled([...pending]); }
  };
}

function stripHeading(raw, heading) {
  const content = raw.trim();
  const [firstLine, ...rest] = content.split('\n');
  return firstLine.trim() === heading.trim() ? rest.join('\n').trim() : content;
}
