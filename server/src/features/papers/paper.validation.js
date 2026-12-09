import { badRequest } from '../../shared/errors.js';
import { OUTLINE_LIMITS } from './paper.prompts.js';
import { PAPER_PROFILES } from './paper.types.js';

export const PAPER_LIMITS = Object.freeze({
  minChars: 3000,
  maxChars: 15000,
  titleMin: 4,
  titleMax: 100,
  disciplineMin: 2,
  disciplineMax: 50,
  requirementsMax: 1000,
  headingMax: 60,
  briefMax: 500
});

export function validatePaperInput(input) {
  const title = text(input.title);
  const discipline = text(input.discipline);
  const requirements = text(input.requirements);
  const targetChars = Number(input.targetChars);
  if (title.length < PAPER_LIMITS.titleMin || title.length > PAPER_LIMITS.titleMax) {
    throw badRequest(`论文题目需要 ${PAPER_LIMITS.titleMin}-${PAPER_LIMITS.titleMax} 个字`, 'PAPER_TITLE_INVALID');
  }
  if (discipline.length < PAPER_LIMITS.disciplineMin || discipline.length > PAPER_LIMITS.disciplineMax) {
    throw badRequest(`学科专业需要 ${PAPER_LIMITS.disciplineMin}-${PAPER_LIMITS.disciplineMax} 个字`, 'PAPER_DISCIPLINE_INVALID');
  }
  if (!Object.hasOwn(PAPER_PROFILES, input.paperType)) {
    throw badRequest('论文类型不支持', 'PAPER_TYPE_INVALID');
  }
  if (!Number.isInteger(targetChars) || targetChars < PAPER_LIMITS.minChars || targetChars > PAPER_LIMITS.maxChars) {
    throw badRequest(`目标字数需要在 ${PAPER_LIMITS.minChars}-${PAPER_LIMITS.maxChars} 之间`, 'PAPER_CHARS_INVALID');
  }
  if (requirements.length > PAPER_LIMITS.requirementsMax) {
    throw badRequest(`补充要求不能超过 ${PAPER_LIMITS.requirementsMax} 字`, 'PAPER_REQUIREMENTS_INVALID');
  }
  return { title, discipline, paperType: input.paperType, targetChars, requirements };
}

export function validateOutline(sections) {
  if (!Array.isArray(sections)
    || sections.length < OUTLINE_LIMITS.minSections || sections.length > OUTLINE_LIMITS.maxSections) {
    throw badRequest(`大纲需要 ${OUTLINE_LIMITS.minSections}-${OUTLINE_LIMITS.maxSections} 个章节`, 'PAPER_OUTLINE_INVALID');
  }
  return sections.map((item, index) => {
    const heading = text(item?.heading);
    const brief = text(item?.brief);
    const targetChars = Number(item?.targetChars);
    if (!heading || heading.length > PAPER_LIMITS.headingMax) {
      throw badRequest(`第 ${index + 1} 章标题不能为空，且不超过 ${PAPER_LIMITS.headingMax} 字`, 'PAPER_OUTLINE_INVALID');
    }
    if (brief.length > PAPER_LIMITS.briefMax) {
      throw badRequest(`第 ${index + 1} 章要点不能超过 ${PAPER_LIMITS.briefMax} 字`, 'PAPER_OUTLINE_INVALID');
    }
    if (!Number.isInteger(targetChars)
      || targetChars < OUTLINE_LIMITS.minSectionChars || targetChars > OUTLINE_LIMITS.maxSectionChars) {
      throw badRequest(
        `第 ${index + 1} 章字数需要在 ${OUTLINE_LIMITS.minSectionChars}-${OUTLINE_LIMITS.maxSectionChars} 之间`,
        'PAPER_OUTLINE_INVALID'
      );
    }
    return { heading, brief, targetChars };
  });
}

function text(value) {
  return String(value ?? '').trim();
}
