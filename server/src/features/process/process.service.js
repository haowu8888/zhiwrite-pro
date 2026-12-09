import { badRequest, notFound } from '../../shared/errors.js';
import { runTransaction } from '../../db/transaction.js';
import { buildRewriteMessages, REWRITE_STRATEGIES, REWRITE_TEMPERATURE, strategyLabel } from './rewrite.prompts.js';
import { createLiveOutputs } from './live-output.js';
import { findMissingProtectTerms } from './protect-terms.js';
import {
  completeProcessingJob, ensureNoProcessingJob, failJob, insertProcessingJob,
  listJobs, selectJob, selectJobOwner
} from './process.repository.js';
import { pointsForChars } from '../points/pricing.js';
import { consoleLogger, logError, redactLogText } from '../../shared/logger.js';
import { BUILTIN_REWRITE_MODES } from './rewrite-modes.js';

const BUILTIN_MODES = new Set(BUILTIN_REWRITE_MODES);
const REWRITE_TONES = new Set(['formal', 'natural', 'concise']);
const LENGTH_MODES = new Set(['keep', 'shorter', 'longer']);
const DEFAULT_STRATEGY = REWRITE_STRATEGIES[0].key;
const MAX_VERSIONS = REWRITE_STRATEGIES.length;
const MAX_INSTRUCTION_CHARS = 500;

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

export function createProcessService({ db, aiSettings, rewriteModes, callChat, pointsService, logger = consoleLogger }) {
  const pendingJobs = new Set();
  const live = createLiveOutputs();
  const sensitiveValues = () => aiSettings.sensitiveValues();

  const service = {
    /** 多版本时每个版本各按字数扣一次积分，pointsRequired 是全部版本的合计。 */
    estimate({ userId, text, versions }) {
      const result = estimatePoints(text);
      const count = normalizeVersions(versions);
      return {
        chars: result.chars,
        versions: count,
        pointsRequired: result.pointsRequired * count,
        balance: pointsService.getBalance(userId)
      };
    },

    async process(input) {
      const text = String(input.text || '').trim();
      const [started] = startJobs({
        userId: input.userId, text, chars: estimatePoints(text).chars,
        options: normalizeOptions(input), entries: [{ strategy: DEFAULT_STRATEGY }]
      });
      const output = await started.task;
      return {
        output,
        chars: started.chars,
        pointsCharged: started.points,
        balance: pointsService.getBalance(input.userId)
      };
    },

    /** 提交改写：versions 个版本同时生成，每个版本用不同的改写侧重。 */
    createJobs(input) {
      const text = String(input.text || '').trim();
      const strategies = REWRITE_STRATEGIES.slice(0, normalizeVersions(input.versions));
      const started = startJobs({
        userId: input.userId, text, chars: estimatePoints(text).chars,
        options: normalizeOptions(input),
        entries: strategies.map(({ key }) => ({ strategy: key }))
      });
      return started.map(({ jobId }) => service.getJob({ userId: input.userId, jobId }));
    },

    /** 再次改稿：以某个成功版本为基础，按用户的修改要求再改一遍；按上一版的字数扣积分。 */
    refine({ userId, jobId, instruction }) {
      const parent = requireJob(userId, jobId);
      if (parent.status !== 'succeeded' || !parent.output) {
        throw badRequest('只有处理成功的改稿才能再次修改');
      }
      if (!parent.inputText) {
        throw badRequest('历史记录缺少原文，不能再次修改');
      }
      const [started] = startJobs({
        userId, text: parent.inputText, chars: estimatePoints(parent.output).chars,
        options: normalizeOptions(parseOptions(parent.optionsJson)),
        entries: [{
          strategy: parent.strategy || DEFAULT_STRATEGY,
          parentJobId: parent.id,
          instruction: normalizeInstruction(instruction),
          previousOutput: parent.output
        }]
      });
      return service.getJob({ userId, jobId: started.jobId });
    },

    getJob({ userId, jobId }) {
      return describeJob(requireJob(userId, jobId));
    },

    retryHistory({ userId, jobId }) {
      const job = requireJob(userId, jobId);
      if (job.parentJobId) {
        return service.refine({ userId, jobId: job.parentJobId, instruction: job.instruction });
      }
      if (!job.inputText) {
        throw badRequest('历史记录缺少原文，不能重新处理');
      }
      const [started] = startJobs({
        userId, text: job.inputText, chars: estimatePoints(job.inputText).chars,
        options: normalizeOptions(parseOptions(job.optionsJson)),
        entries: [{ strategy: job.strategy || DEFAULT_STRATEGY }]
      });
      return service.getJob({ userId, jobId: started.jobId });
    },

    /** 订阅生成中的输出；任务已结束时 live 为 null，调用方直接用 job 的最终状态。 */
    subscribe({ userId, jobId }, listener) {
      const job = service.getJob({ userId, jobId });
      return { job, live: job.status === 'processing' ? live.subscribe(jobId, listener) : null };
    },

    listHistory(userId, filters = {}) {
      return listJobs(db, userId, filters).map((item) => ({ ...item, strategyLabel: strategyLabel(item.strategy) }));
    },

    async waitForIdle() {
      await Promise.allSettled([...pendingJobs]);
    }
  };
  return service;

  function requireJob(userId, jobId) {
    const job = selectJob(db, userId, jobId);
    if (!job) {
      throw notFound('处理任务不存在');
    }
    return job;
  }

  /** 自定义模式按 id 校验：管理员删掉后，历史记录里的重新处理和再次改稿会明确报错。 */
  function normalizeOptions(input) {
    const options = normalizeRewriteOptions(input);
    if (!BUILTIN_MODES.has(options.mode) && !rewriteModes.find(options.mode)) {
      throw badRequest('这个改写模式不存在或已被管理员删除，请换一个模式');
    }
    return options;
  }

  /** 同一批任务（多个版本）一起检查余额、一起入库，然后各自调用 AI；每个版本成功后单独扣积分。 */
  function startJobs({ userId, text, chars, options, entries }) {
    const points = pointsForChars(chars);
    const customPrompt = rewriteModes.find(options.mode)?.prompt || '';
    if (pointsService.getBalance(userId) < points * entries.length) {
      throw badRequest('积分余额不足');
    }
    const settings = aiSettings.requireSettings();
    const jobIds = runTransaction(db, () => {
      ensureNoProcessingJob(db, userId);
      return entries.map((entry) => insertProcessingJob(db, { userId, text, chars, options, ...entry }));
    });
    return jobIds.map((jobId, index) => ({
      jobId,
      chars,
      points,
      task: trackJob({ jobId, text, chars, points, options, settings, customPrompt, ...entries[index] })
    }));
  }

  function trackJob(input) {
    const task = executeJob(input);
    pendingJobs.add(task);
    task.then(() => pendingJobs.delete(task), (err) => {
      pendingJobs.delete(task);
      logError({ logger, err, event: 'process_job_failed', sensitiveValues,
        context: { jobId: input.jobId } });
    });
    return task;
  }

  async function executeJob(input) {
    const { jobId } = input;
    live.start(jobId);
    try {
      return await completeJob(input);
    } catch (err) {
      try {
        failJob(db, { jobId, errorMessage: redactLogText(err.message, sensitiveValues) });
      } catch (writeError) {
        throw new AggregateError([err, writeError], '处理失败且无法保存任务失败状态');
      }
      throw err;
    } finally {
      live.finish(jobId);
    }
  }

  async function completeJob({ jobId, text, chars, points, options, settings, customPrompt, strategy, instruction, previousOutput }) {
    const refine = previousOutput ? { previousOutput, instruction } : undefined;
    const output = await callChat(settings, buildRewriteMessages({ text, options, strategy, refine, customPrompt }), {
      temperature: REWRITE_TEMPERATURE,
      onDelta: (delta) => live.append(jobId, delta)
    });
    runTransaction(db, () => {
      pointsService.consumePoints({
        userId: selectJobOwner(db, jobId),
        points,
        relatedId: String(jobId),
        note: ledgerNote({ chars, strategy, refine })
      });
      completeProcessingJob(db, { jobId, points, output });
    });
    return output;
  }
}

function ledgerNote({ chars, strategy, refine }) {
  if (refine) return `再次改稿 ${chars} 字`;
  return strategy === DEFAULT_STRATEGY ? `处理 ${chars} 字` : `处理 ${chars} 字（${strategyLabel(strategy)}）`;
}

function normalizeRewriteOptions(input) {
  const options = {
    protect: String(input.protect || '').trim(),
    mode: input.mode || 'academic',
    tone: input.tone || 'formal',
    length: input.length || 'keep'
  };
  ensureAllowed(REWRITE_TONES, options.tone, '语气选项不允许');
  ensureAllowed(LENGTH_MODES, options.length, '长度选项不允许');
  return options;
}

function normalizeVersions(raw) {
  if (raw === undefined || raw === null || raw === '') return 1;
  const count = Number(raw);
  if (!Number.isInteger(count) || count < 1 || count > MAX_VERSIONS) {
    throw badRequest(`版本数只能是 1 到 ${MAX_VERSIONS}`);
  }
  return count;
}

function normalizeInstruction(raw) {
  const instruction = String(raw || '').trim();
  if (!instruction) {
    throw badRequest('请填写这次要怎么改');
  }
  if (instruction.length > MAX_INSTRUCTION_CHARS) {
    throw badRequest(`修改要求最多 ${MAX_INSTRUCTION_CHARS} 字`);
  }
  return instruction;
}

function ensureAllowed(allowed, value, message) {
  if (!allowed.has(value)) {
    throw badRequest(message);
  }
}

function describeJob(job) {
  const options = parseOptions(job.optionsJson);
  return {
    ...job,
    strategyLabel: strategyLabel(job.strategy),
    missingProtectTerms: findMissingProtectTerms(options.protect, job.output)
  };
}

function parseOptions(raw) {
  if (!raw) return {};
  return JSON.parse(raw);
}
