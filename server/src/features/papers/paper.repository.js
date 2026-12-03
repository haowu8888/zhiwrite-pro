import { conflict, notFound } from '../../shared/errors.js';

const PAPER_COLUMNS = `
  id, title, discipline, paper_type AS paperType, target_chars AS targetChars,
  requirements, search_keywords_json AS searchKeywordsJson, status,
  written_chars AS writtenChars, charged_points AS chargedPoints,
  error_message AS errorMessage, references_error AS referencesError,
  created_at AS createdAt, updated_at AS updatedAt
`;
const LIST_LIMIT = 50;

export function insertPaper(db, { userId, input }) {
  try {
    const result = db.prepare(`
      INSERT INTO papers (user_id, title, discipline, paper_type, target_chars, requirements, status)
      VALUES (?, ?, ?, ?, ?, ?, 'outlining')
    `).run(userId, input.title, input.discipline, input.paperType, input.targetChars, input.requirements);
    return Number(result.lastInsertRowid);
  } catch (err) {
    throw translateActiveConflict(err);
  }
}

export function findPaper(db, { userId, paperId }) {
  const row = db.prepare(`SELECT ${PAPER_COLUMNS} FROM papers WHERE id = ? AND user_id = ?`).get(paperId, userId);
  if (!row) throw notFound('论文不存在');
  const { searchKeywordsJson, ...paper } = row;
  return { ...paper, searchKeywords: JSON.parse(searchKeywordsJson) };
}

export function findPaperOwner(db, paperId) {
  return db.prepare('SELECT user_id AS userId FROM papers WHERE id = ?').get(paperId).userId;
}

export function listPapers(db, userId) {
  return db.prepare(`
    SELECT id, title, paper_type AS paperType, target_chars AS targetChars, status,
      written_chars AS writtenChars, charged_points AS chargedPoints, created_at AS createdAt
    FROM papers WHERE user_id = ? ORDER BY id DESC LIMIT ?
  `).all(userId, LIST_LIMIT);
}

export function listSections(db, paperId) {
  return db.prepare(`
    SELECT id, position, heading, brief, target_chars AS targetChars, content, status
    FROM paper_sections WHERE paper_id = ? ORDER BY position
  `).all(paperId);
}

export function replaceSections(db, { paperId, sections }) {
  db.prepare('DELETE FROM paper_sections WHERE paper_id = ?').run(paperId);
  const insert = db.prepare(`
    INSERT INTO paper_sections (paper_id, position, heading, brief, target_chars)
    VALUES (?, ?, ?, ?, ?)
  `);
  sections.forEach((section, index) => {
    insert.run(paperId, index + 1, section.heading, section.brief, section.targetChars);
  });
}

/** 仅在当前状态属于 from 时切换，返回是否切换成功。 */
export function transitionPaper(db, { paperId, from, to, errorMessage = null }) {
  const placeholders = from.map(() => '?').join(', ');
  try {
    const result = db.prepare(`
      UPDATE papers SET status = ?, error_message = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status IN (${placeholders})
    `).run(to, errorMessage, paperId, ...from);
    return Number(result.changes) === 1;
  } catch (err) {
    throw translateActiveConflict(err);
  }
}

export function saveKeywords(db, { paperId, keywords }) {
  db.prepare('UPDATE papers SET search_keywords_json = ? WHERE id = ?').run(JSON.stringify(keywords), paperId);
}

export function markSection(db, { sectionId, status }) {
  db.prepare('UPDATE paper_sections SET status = ? WHERE id = ?').run(status, sectionId);
}

export function saveSectionContent(db, { sectionId, content }) {
  db.prepare("UPDATE paper_sections SET content = ?, status = 'done' WHERE id = ?").run(content, sectionId);
}

export function addWrittenChars(db, { paperId, chars, points }) {
  db.prepare(`
    UPDATE papers SET written_chars = written_chars + ?, charged_points = charged_points + ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(chars, points, paperId);
}

export function deletePaper(db, { userId, paperId }) {
  const result = db.prepare(`
    DELETE FROM papers WHERE id = ? AND user_id = ? AND status NOT IN ('outlining', 'writing')
  `).run(paperId, userId);
  if (Number(result.changes) !== 1) throw conflict('论文正在生成中或不存在，不能删除');
}

export function recoverInterruptedPapers(db) {
  const outlines = db.prepare(`
    UPDATE papers SET status = 'failed', error_message = '服务重启，大纲生成已中断，请重新生成大纲',
      updated_at = CURRENT_TIMESTAMP WHERE status = 'outlining'
  `).run();
  const writing = db.prepare(`
    UPDATE papers SET status = 'paused', error_message = '服务重启，写作已暂停，点击继续生成即可接着写',
      updated_at = CURRENT_TIMESTAMP WHERE status = 'writing'
  `).run();
  db.prepare("UPDATE paper_sections SET status = 'pending' WHERE status = 'writing'").run();
  return Number(outlines.changes) + Number(writing.changes);
}

function translateActiveConflict(err) {
  if (String(err.message).includes('UNIQUE')) {
    return conflict('你已有一篇论文正在生成，请等它完成后再开始新的', 'PAPER_BUSY');
  }
  return err;
}
