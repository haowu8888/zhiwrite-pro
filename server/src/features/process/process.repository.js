import { conflict } from '../../shared/errors.js';

const PREVIEW_CHARS = 160;
const HISTORY_LIMIT = 50;

const JOB_COLUMNS = `
  id, input_chars AS inputChars, charged_points AS pointsCharged,
  charged_points AS chargedPoints, input_preview AS inputPreview,
  input_text AS inputText, output_preview AS outputPreview,
  output_text AS output, options_json AS optionsJson, strategy,
  parent_job_id AS parentJobId, instruction, status,
  error_message AS errorMessage, created_at AS createdAt,
  completed_at AS completedAt`;

/** 同一用户同时只能有一批任务在跑（一批最多几个版本）；调用方需在事务里调用，保证检查和插入之间不插队。 */
export function ensureNoProcessingJob(db, userId) {
  const running = db.prepare(`
    SELECT 1 FROM process_jobs WHERE user_id = ? AND status = 'processing' LIMIT 1
  `).get(userId);
  if (running) {
    throw conflict('已有文本正在处理，请完成后再提交');
  }
}

/** job：{ userId, text, chars, options, strategy, parentJobId?, instruction? }；input_chars 记的是本次实际改写（计费）的字数。 */
export function insertProcessingJob(db, job) {
  try {
    const result = db.prepare(`
      INSERT INTO process_jobs
        (user_id, input_chars, input_preview, input_text, options_json,
          strategy, parent_job_id, instruction, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processing')
    `).run(
      job.userId,
      job.chars,
      previewText(job.text),
      job.text,
      JSON.stringify(job.options),
      job.strategy,
      job.parentJobId ?? null,
      job.instruction ?? null
    );
    return Number(result.lastInsertRowid);
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      throw conflict('已有文本正在处理，请完成后再提交');
    }
    throw err;
  }
}

export function completeProcessingJob(db, { jobId, points, output }) {
  const updated = db.prepare(`
    UPDATE process_jobs
    SET charged_points = ?, output_preview = ?, output_text = ?,
      status = 'succeeded', completed_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'processing'
  `).run(points, previewText(output), output, jobId);
  if (Number(updated.changes) !== 1) {
    throw conflict('处理任务状态已改变，请刷新历史记录', 'PROCESS_STATE_CHANGED');
  }
}

export function failJob(db, { jobId, errorMessage }) {
  db.prepare(`
    UPDATE process_jobs
    SET status = 'failed', error_message = ?, completed_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'processing'
  `).run(errorMessage, jobId);
}

export function selectJob(db, userId, jobId) {
  return db.prepare(`SELECT ${JOB_COLUMNS} FROM process_jobs WHERE id = ? AND user_id = ?`).get(jobId, userId);
}

export function selectJobOwner(db, jobId) {
  return db.prepare('SELECT user_id AS userId FROM process_jobs WHERE id = ?').get(jobId).userId;
}

export function listJobs(db, userId, filters) {
  const conditions = ['user_id = ?'];
  const params = [userId];
  if (filters.status) {
    conditions.push('status = ?');
    params.push(String(filters.status));
  }
  if (filters.keyword) {
    conditions.push('(input_preview LIKE ? OR output_preview LIKE ? OR output_text LIKE ?)');
    const keyword = `%${String(filters.keyword).trim()}%`;
    params.push(keyword, keyword, keyword);
  }
  return db.prepare(`
    SELECT id, input_chars AS inputChars, charged_points AS chargedPoints,
      input_preview AS inputPreview, output_preview AS outputPreview,
      output_text AS output, strategy, parent_job_id AS parentJobId, instruction,
      status, error_message AS errorMessage,
      created_at AS createdAt, completed_at AS completedAt
    FROM process_jobs
    WHERE ${conditions.join(' AND ')}
    ORDER BY id DESC
    LIMIT ?
  `).all(...params, HISTORY_LIMIT);
}

function previewText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS);
}
