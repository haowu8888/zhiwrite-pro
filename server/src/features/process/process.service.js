import { badRequest, conflict, notFound } from '../../shared/errors.js';
import { runTransaction } from '../../db/transaction.js';
import { buildRewriteMessages, REWRITE_TEMPERATURE } from './rewrite.prompts.js';
import { createLiveOutputs } from './live-output.js';
import { findMissingProtectTerms } from './protect-terms.js';
import { pointsForChars } from '../points/pricing.js';
import { consoleLogger, logError, redactLogText } from '../../shared/logger.js';

const REWRITE_MODES = new Set(['academic', 'business', 'plain']);
const REWRITE_TONES = new Set(['formal', 'natural', 'concise']);
const LENGTH_MODES = new Set(['keep', 'shorter', 'longer']);
const PREVIEW_CHARS = 160;
const HISTORY_LIMIT = 50;

export function estimatePoints(text) {
  const chars = String(text || '').trim().length;
  if (chars === 0) {
    throw badRequest('请输入原文');
  }
  return {
    chars,
    pointsRequired: pointsForChars(chars)
  };
}

export function createProcessService({ db, aiSettings, callChat, pointsService, logger = consoleLogger }) {
  const pendingJobs = new Set();
  const live = createLiveOutputs();
  const sensitiveValues = () => aiSettings.sensitiveValues();

  return {
    estimate({ userId, text }) {
      const result = estimatePoints(text);
      return {
        ...result,
        balance: pointsService.getBalance(userId)
      };
    },

    async process(input) {
      const { userId } = input;
      const text = String(input.text || '').trim();
      const estimate = this.estimate({ userId, text });
      const options = normalizeRewriteOptions(input);
      if (estimate.balance < estimate.pointsRequired) {
        throw badRequest('积分余额不足');
      }
      const settings = aiSettings.requireSettings();

      const job = createProcessingJob({ db, userId, text, estimate, options });

      const output = await trackJob({ jobId: job.lastInsertRowid, text, options, estimate, settings });
      return buildProcessResult({ userId, output, estimate });
    },

    createJob(input) {
      const { userId } = input;
      const text = String(input.text || '').trim();
      const estimate = this.estimate({ userId, text });
      const options = normalizeRewriteOptions(input);
      if (estimate.balance < estimate.pointsRequired) {
        throw badRequest('积分余额不足');
      }
      const settings = aiSettings.requireSettings();
      const job = createProcessingJob({ db, userId, text, estimate, options });
      trackJob({ jobId: job.lastInsertRowid, text, options, estimate, settings });
      return this.getJob({ userId, jobId: Number(job.lastInsertRowid) });
    },

    getJob({ userId, jobId }) {
      const job = selectJob(db, userId, jobId);
      if (!job) {
        throw notFound('处理任务不存在');
      }
      return withProtectCheck(job);
    },

    retryHistory({ userId, jobId }) {
      const job = selectJob(db, userId, jobId);
      if (!job) {
        throw notFound('处理任务不存在');
      }
      if (!job.inputText) {
        throw badRequest('历史记录缺少原文，不能重新处理');
      }
      const options = parseOptions(job.optionsJson);
      return this.createJob({ userId, text: job.inputText, ...options });
    },

    /** 订阅生成中的输出；任务已结束时 live 为 null，调用方直接用 job 的最终状态。 */
    subscribe({ userId, jobId }, listener) {
      const job = this.getJob({ userId, jobId });
      return { job, live: job.status === 'processing' ? live.subscribe(jobId, listener) : null };
    },

    listHistory(userId, filters = {}) {
      return listJobs(db, userId, filters);
    },

    async waitForIdle() {
      await Promise.allSettled([...pendingJobs]);
    }
  };

  function trackJob(input) {
    const task = executeJob(input);
    pendingJobs.add(task);
    task.then(() => pendingJobs.delete(task), (err) => {
      pendingJobs.delete(task);
      logError({ logger, err, event: 'process_job_failed', sensitiveValues,
        context: { jobId: Number(input.jobId) } });
    });
    return task;
  }

  async function executeJob(input) {
    const jobId = Number(input.jobId);
    live.start(jobId);
    try {
      return await completeJob({ ...input, jobId });
    } catch (err) {
      try {
        failJob({ db, jobId: input.jobId,
          errorMessage: redactLogText(err.message, sensitiveValues) });
      } catch (writeError) {
        throw new AggregateError([err, writeError], '处理失败且无法保存任务失败状态');
      }
      throw err;
    } finally {
      live.finish(jobId);
    }
  }

  async function completeJob({ jobId, text, options, estimate, settings }) {
    const output = await callChat(settings, buildRewriteMessages({ text, options }), {
      temperature: REWRITE_TEMPERATURE,
      onDelta: (delta) => live.append(jobId, delta)
    });
    runTransaction(db, () => {
      pointsService.consumePoints({
        userId: selectJobOwner(db, jobId),
        points: estimate.pointsRequired,
        relatedId: String(jobId),
        note: `处理 ${estimate.chars} 字`
      });
      const updated = db.prepare(`
        UPDATE process_jobs
        SET charged_points = ?, output_preview = ?, output_text = ?,
          status = 'succeeded', completed_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'processing'
      `).run(estimate.pointsRequired, previewText(output), output, jobId);
      if (Number(updated.changes) !== 1) {
        throw conflict('处理任务状态已改变，请刷新历史记录', 'PROCESS_STATE_CHANGED');
      }
    });
    return output;
  }

  function buildProcessResult({ userId, output, estimate }) {
    return {
      output,
      chars: estimate.chars,
      pointsCharged: estimate.pointsRequired,
      balance: pointsService.getBalance(userId)
    };
  }
}

function normalizeRewriteOptions(input) {
  const options = {
    protect: String(input.protect || '').trim(),
    mode: input.mode || 'academic',
    tone: input.tone || 'formal',
    length: input.length || 'keep'
  };
  ensureAllowed(REWRITE_MODES, options.mode, '处理模式不允许');
  ensureAllowed(REWRITE_TONES, options.tone, '语气选项不允许');
  ensureAllowed(LENGTH_MODES, options.length, '长度选项不允许');
  return options;
}

function ensureAllowed(allowed, value, message) {
  if (!allowed.has(value)) {
    throw badRequest(message);
  }
}

function createProcessingJob({ db, userId, text, estimate, options }) {
  try {
    return db.prepare(`
      INSERT INTO process_jobs
        (user_id, input_chars, input_preview, input_text, options_json, status)
      VALUES (?, ?, ?, ?, ?, 'processing')
    `).run(
      userId,
      estimate.chars,
      previewText(text),
      text,
      JSON.stringify(options)
    );
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      throw conflict('已有文本正在处理，请完成后再提交');
    }
    throw err;
  }
}

function failJob({ db, jobId, errorMessage }) {
  db.prepare(`
    UPDATE process_jobs
    SET status = 'failed', error_message = ?, completed_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'processing'
  `).run(errorMessage, jobId);
}

function selectJob(db, userId, jobId) {
  return db.prepare(`
    SELECT id, input_chars AS inputChars, charged_points AS pointsCharged,
      charged_points AS chargedPoints, input_preview AS inputPreview,
      input_text AS inputText, output_preview AS outputPreview,
      output_text AS output, options_json AS optionsJson, status,
      error_message AS errorMessage, created_at AS createdAt,
      completed_at AS completedAt
    FROM process_jobs
    WHERE id = ? AND user_id = ?
  `).get(jobId, userId);
}

function selectJobOwner(db, jobId) {
  return db.prepare('SELECT user_id AS userId FROM process_jobs WHERE id = ?').get(jobId).userId;
}

function listJobs(db, userId, filters) {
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
      output_text AS output, status, error_message AS errorMessage,
      created_at AS createdAt, completed_at AS completedAt
    FROM process_jobs
    WHERE ${conditions.join(' AND ')}
    ORDER BY id DESC
    LIMIT ?
  `).all(...params, HISTORY_LIMIT);
}

function withProtectCheck(job) {
  const options = parseOptions(job.optionsJson);
  return { ...job, missingProtectTerms: findMissingProtectTerms(options.protect, job.output) };
}

function parseOptions(raw) {
  if (!raw) return {};
  return JSON.parse(raw);
}

function previewText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS);
}
