import { runTransaction } from '../../db/transaction.js';
import { badRequest, conflict } from '../../shared/errors.js';
import { consoleLogger } from '../../shared/logger.js';
import { pointsForChars } from '../points/pricing.js';
import { createPaperWriter } from './paper.writer.js';
import { createPaperLive } from './paper-live.js';
import { paperProfile } from './paper.types.js';
import { formatReference } from '../references/gbt7714.js';
import { citedReferenceList } from '../references/references.service.js';
import { listReferences, removeReference } from '../references/references.repository.js';
import { validateOutline, validatePaperInput } from './paper.validation.js';
import {
  deletePaper, findPaper, insertPaper, listPapers, listSections, replaceSections, transitionPaper
} from './paper.repository.js';

export function createPaperService({
  db, aiSettings, callChat, pointsService, findReferences, topUpHint, logger = consoleLogger
}) {
  const live = createPaperLive();
  const writer = createPaperWriter({
    db, callChat, pointsService, findReferences, live, logger, topUpHint,
    sensitiveValues: () => aiSettings.sensitiveValues()
  });

  function requireOutlineReady(userId, paperId) {
    const paper = findPaper(db, { userId, paperId });
    if (paper.status !== 'outline_ready') {
      throw conflict('只有确认大纲阶段可以调整参考文献', 'PAPER_STATE_INVALID');
    }
    return paper;
  }

  function requireAffordable(userId, points) {
    const balance = pointsService.getBalance(userId);
    if (balance < points) {
      throw badRequest(`积分不足：预计需要 ${points} 积分，当前余额 ${balance} 积分`, 'INSUFFICIENT_POINTS');
    }
  }

  function detail(userId, paperId) {
    const paper = findPaper(db, { userId, paperId });
    const sections = listSections(db, paperId);
    const plannedChars = sections.reduce((sum, section) => sum + section.targetChars, 0);
    const remainingChars = sections.filter((section) => section.status !== 'done')
      .reduce((sum, section) => sum + section.targetChars, 0);
    return {
      paper,
      sections,
      references: describeReferences(paper, listReferences(db, paperId)),
      estimate: {
        plannedChars,
        plannedPoints: pointsForChars(plannedChars),
        remainingPoints: Math.max(0, pointsForChars(paper.writtenChars + remainingChars) - paper.chargedPoints)
      }
    };
  }

  return {
    list: (userId) => listPapers(db, userId),
    get: ({ userId, paperId }) => detail(userId, paperId),

    /** 新建论文并在后台生成大纲（大纲不扣积分，但余额要够写完全文）。 */
    create({ userId, input }) {
      const paper = validatePaperInput(input);
      const settings = aiSettings.requireSettings();
      requireAffordable(userId, pointsForChars(paper.targetChars));
      const paperId = insertPaper(db, { userId, input: paper });
      writer.startOutline({ paperId, paper, settings });
      return detail(userId, paperId);
    },

    regenerateOutline({ userId, paperId }) {
      const settings = aiSettings.requireSettings();
      const paper = findPaper(db, { userId, paperId });
      if (!transitionPaper(db, { paperId, from: ['outline_ready', 'failed'], to: 'outlining' })) {
        throw conflict('只有大纲阶段的论文可以重新生成大纲', 'PAPER_STATE_INVALID');
      }
      writer.startOutline({ paperId, paper, settings });
      return detail(userId, paperId);
    },

    updateOutline({ userId, paperId, sections }) {
      const outline = validateOutline(sections);
      const paper = findPaper(db, { userId, paperId });
      if (paper.status !== 'outline_ready') {
        throw conflict('正文开始生成后不能再修改大纲', 'PAPER_STATE_INVALID');
      }
      runTransaction(db, () => replaceSections(db, { paperId, sections: outline }));
      return detail(userId, paperId);
    },

    /** 开始写正文，或从暂停处继续。 */
    startWriting({ userId, paperId }) {
      const settings = aiSettings.requireSettings();
      const current = detail(userId, paperId);
      if (!['outline_ready', 'paused'].includes(current.paper.status)) {
        throw conflict('当前状态不能开始写正文', 'PAPER_STATE_INVALID');
      }
      requireAffordable(userId, current.estimate.remainingPoints);
      if (!transitionPaper(db, { paperId, from: ['outline_ready', 'paused'], to: 'writing' })) {
        throw conflict('论文状态已改变，请刷新', 'PAPER_STATE_INVALID');
      }
      writer.startWriting({ paperId, settings });
      return detail(userId, paperId);
    },

    async refreshReferences({ userId, paperId }) {
      const paper = requireOutlineReady(userId, paperId);
      await findReferences({
        paperId, title: paper.title, keywords: paper.searchKeywords, limits: paperProfile(paper.paperType).references
      });
      return detail(userId, paperId);
    },

    removeReference({ userId, paperId, referenceId }) {
      requireOutlineReady(userId, paperId);
      if (!runTransaction(db, () => removeReference(db, { paperId, referenceId }))) {
        throw conflict('这篇参考文献已经不在列表里了', 'REFERENCE_NOT_FOUND');
      }
      return detail(userId, paperId);
    },

    /** 订阅写作中的实时输出；不在写作中时 live 为 null。 */
    subscribe({ userId, paperId }, listener) {
      const paper = findPaper(db, { userId, paperId });
      return { paper, live: paper.status === 'writing' ? live.subscribe(paperId, listener) : null };
    },

    remove: ({ userId, paperId }) => deletePaper(db, { userId, paperId }),
    waitForIdle: () => writer.waitForIdle()
  };
}

// 完成前给出候选文献（编号与正文 [n] 一致）；完成后给出按引用顺序编号的文末列表。
function describeReferences(paper, references) {
  return {
    error: paper.referencesError,
    items: references.map((reference) => ({
      id: reference.id,
      position: reference.position,
      formatted: formatReference(reference, reference.position),
      abstract: reference.abstract,
      cited: Boolean(reference.citedOrder)
    })),
    final: paper.status === 'completed' ? citedReferenceList(references) : []
  };
}
