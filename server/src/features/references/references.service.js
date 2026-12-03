import { runTransaction } from '../../db/transaction.js';
import { formatReference } from './gbt7714.js';
import { replaceReferences, setReferencesError } from './references.repository.js';

export const REFERENCE_LIMITS = Object.freeze({ maxReferences: 15, perQuery: 8, maxQueries: 4 });

/** 按题目和大纲关键词检索真实文献，去重后交替合并各次检索的结果。失败时记下原因，不影响大纲。 */
export function createReferenceFinder({ db, searchWorks, scholarSettings }) {
  return async function findReferences({ paperId, title, keywords }) {
    const queries = [...new Set([title, ...keywords])].slice(0, REFERENCE_LIMITS.maxQueries);
    try {
      const batches = [];
      for (const query of queries) {
        batches.push(await searchWorks({ query, apiKey: scholarSettings.apiKey(), perPage: REFERENCE_LIMITS.perQuery }));
      }
      const works = interleaveUnique(batches).slice(0, REFERENCE_LIMITS.maxReferences);
      runTransaction(db, () => {
        replaceReferences(db, { paperId, works });
        setReferencesError(db, { paperId, message: works.length ? null : '没有检索到带摘要的相关文献，正文需要引用的地方会标「[待补充文献]」' });
      });
      return works.length;
    } catch (err) {
      setReferencesError(db, { paperId, message: `文献检索失败：${err.message}` });
      return 0;
    }
  };
}

function interleaveUnique(batches) {
  const seen = new Set();
  const merged = [];
  const longest = Math.max(0, ...batches.map((batch) => batch.length));
  for (let index = 0; index < longest; index += 1) {
    for (const batch of batches) {
      const work = batch[index];
      const key = work && (work.doi || work.title.toLowerCase().replace(/\s+/g, ''));
      if (work && !seen.has(work.sourceId) && !seen.has(key)) {
        seen.add(work.sourceId);
        seen.add(key);
        merged.push(work);
      }
    }
  }
  return merged;
}

/** 文末参考文献：只列正文实际引用到的，按引用顺序编号。 */
export function citedReferenceList(references) {
  return references.filter((reference) => reference.citedOrder)
    .sort((a, b) => a.citedOrder - b.citedOrder)
    .map((reference) => formatReference(reference, reference.citedOrder));
}

/** 写作中给用户看的候选列表，编号与正文里的 [n] 一致。 */
export function candidateReferenceList(references) {
  return references.map((reference) => formatReference(reference, reference.position));
}
