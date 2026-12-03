const COLUMNS = `
  id, position, source_id AS sourceId, title, authors_json AS authorsJson, year, venue,
  volume, issue, pages, doi, work_type AS workType, language, abstract, cited_order AS citedOrder
`;

export function listReferences(db, paperId) {
  return db.prepare(`SELECT ${COLUMNS} FROM paper_references WHERE paper_id = ? ORDER BY position`).all(paperId)
    .map(({ authorsJson, ...reference }) => ({ ...reference, authors: JSON.parse(authorsJson) }));
}

export function replaceReferences(db, { paperId, works }) {
  db.prepare('DELETE FROM paper_references WHERE paper_id = ?').run(paperId);
  const insert = db.prepare(`
    INSERT INTO paper_references (paper_id, position, source_id, title, authors_json, year, venue,
      volume, issue, pages, doi, work_type, language, abstract)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  works.forEach((work, index) => insert.run(
    paperId, index + 1, work.sourceId, work.title, JSON.stringify(work.authors), work.year, work.venue,
    work.volume, work.issue, work.pages, work.doi, work.workType, work.language, work.abstract
  ));
}

/** 删除一篇后把编号重新排成连续的 1..n。 */
export function removeReference(db, { paperId, referenceId }) {
  const result = db.prepare('DELETE FROM paper_references WHERE id = ? AND paper_id = ?').run(referenceId, paperId);
  const remaining = db.prepare('SELECT id FROM paper_references WHERE paper_id = ? ORDER BY position').all(paperId);
  const update = db.prepare('UPDATE paper_references SET position = ? WHERE id = ?');
  remaining.forEach((row, index) => update.run(-(index + 1), row.id));
  remaining.forEach((row, index) => update.run(index + 1, row.id));
  return Number(result.changes) === 1;
}

export function setReferencesError(db, { paperId, message }) {
  db.prepare('UPDATE papers SET references_error = ? WHERE id = ?').run(message, paperId);
}

export function saveCitedOrder(db, { paperId, order }) {
  db.prepare('UPDATE paper_references SET cited_order = NULL WHERE paper_id = ?').run(paperId);
  const update = db.prepare('UPDATE paper_references SET cited_order = ? WHERE paper_id = ? AND position = ?');
  order.forEach((position, index) => update.run(index + 1, paperId, position));
}
