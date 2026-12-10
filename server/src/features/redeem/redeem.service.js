import { runTransaction } from '../../db/transaction.js';
import { badRequest, conflict } from '../../shared/errors.js';
import { selectPage } from '../admin/admin.queries.js';
import { writeAudit } from '../admin/admin.service.js';
import {
  formatRedeemCode,
  generateRedeemCode,
  hashRedeemCode,
  normalizeRedeemCode,
  redeemCodeHint
} from './redeem-code.js';

export const REDEEM_LIMITS = Object.freeze({
  maxBatchSize: 200,
  maxPoints: 10000,
  maxNoteLength: 50
});
const CODE_STATUSES = Object.freeze(['active', 'redeemed', 'disabled']);
const BATCH_SUFFIX_LENGTH = 4;
const ISO_DATE_LENGTH = 10;

export function createRedeemService({ db, pointsService, now = () => new Date() }) {
  return {
    redeem: ({ userId, code }) => redeemCode({ db, pointsService, now, userId, code }),
    generateBatch: (input) => generateBatch({ db, now, ...input }),
    pageCodes: (filters = {}) => pageCodes(db, filters),
    disableCode: (input) => disableCode({ db, now, ...input })
  };
}

async function redeemCode({ db, pointsService, now, userId, code }) {
  const row = db.prepare('SELECT * FROM redeem_codes WHERE code_hash = ?').get(hashRedeemCode(normalizeRedeemCode(code)));
  assertRedeemable(row);
  const pointsBalance = await pointsService.credit({
    userId,
    points: row.points,
    type: 'recharge',
    relatedId: `redeem:${row.id}`,
    note: `兑换码 ****${row.code_hint}（批次 ${row.batch_no}）`,
    idemKey: `zw:redeem:${row.id}`,
    claim: () => claimCode({ db, now, userId, row }),
    release: () => releaseCode(db, row.id)
  });
  return { points: row.points, pointsBalance };
}

function claimCode({ db, now, userId, row }) {
  const result = db.prepare(`
    UPDATE redeem_codes SET status = 'redeemed', redeemed_by = ?, redeemed_at = ?
    WHERE id = ? AND status = 'active'
  `).run(userId, now().toISOString(), row.id);
  if (result.changes !== 1) {
    throw conflict('这个兑换码已经被使用过了', 'REDEEM_CODE_USED');
  }
}

// 通行证入账失败：兑换码退回可用，用户可以重新兑换。
function releaseCode(db, codeId) {
  db.prepare(`
    UPDATE redeem_codes SET status = 'active', redeemed_by = NULL, redeemed_at = NULL
    WHERE id = ? AND status = 'redeemed'
  `).run(codeId);
}

function assertRedeemable(row) {
  if (!row) throw badRequest('兑换码无效，请核对后重新输入', 'REDEEM_CODE_INVALID');
  if (row.status === 'redeemed') throw conflict('这个兑换码已经被使用过了', 'REDEEM_CODE_USED');
  if (row.status === 'disabled') throw badRequest('这个兑换码已作废，请联系卖家处理', 'REDEEM_CODE_DISABLED');
}

function generateBatch({ db, now, adminId, points, count, note }) {
  const input = validateBatchInput({ points, count, note });
  const batchNo = createBatchNo(now());
  const codes = Array.from({ length: input.count }, () => generateRedeemCode());
  runTransaction(db, () => {
    const insert = db.prepare(`
      INSERT INTO redeem_codes (code_hash, code_hint, points, batch_no, batch_note, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    codes.forEach((code) => {
      insert.run(hashRedeemCode(code), redeemCodeHint(code), input.points, batchNo, input.note, adminId);
    });
    writeAudit(db, {
      adminId,
      action: 'redeem_codes_generated',
      targetType: 'redeem_batch',
      targetId: batchNo,
      detail: { count: input.count, points: input.points, note: input.note }
    });
  });
  return { batchNo, points: input.points, note: input.note, codes: codes.map(formatRedeemCode) };
}

function validateBatchInput({ points, count, note }) {
  const cleanPoints = Number(points);
  if (!Number.isInteger(cleanPoints) || cleanPoints < 1 || cleanPoints > REDEEM_LIMITS.maxPoints) {
    throw badRequest(`每张积分必须是 1–${REDEEM_LIMITS.maxPoints} 的整数`, 'REDEEM_POINTS_INVALID');
  }
  const cleanCount = Number(count);
  if (!Number.isInteger(cleanCount) || cleanCount < 1 || cleanCount > REDEEM_LIMITS.maxBatchSize) {
    throw badRequest(`一次最多生成 ${REDEEM_LIMITS.maxBatchSize} 张，数量必须是正整数`, 'REDEEM_COUNT_INVALID');
  }
  const cleanNote = String(note ?? '').trim();
  if (cleanNote.length > REDEEM_LIMITS.maxNoteLength) {
    throw badRequest(`批次备注不能超过 ${REDEEM_LIMITS.maxNoteLength} 个字`, 'REDEEM_NOTE_INVALID');
  }
  return { points: cleanPoints, count: cleanCount, note: cleanNote || null };
}

function createBatchNo(date) {
  const day = date.toISOString().slice(0, ISO_DATE_LENGTH).replaceAll('-', '');
  return `RB${day}-${generateRedeemCode().slice(0, BATCH_SUFFIX_LENGTH)}`;
}

function pageCodes(db, filters) {
  const clauses = [];
  const params = [];
  if (filters.status) {
    if (!CODE_STATUSES.includes(filters.status)) throw badRequest('兑换码状态不正确');
    clauses.push('c.status = ?');
    params.push(filters.status);
  }
  const keyword = String(filters.keyword || '').trim();
  if (keyword) {
    clauses.push("(c.batch_no LIKE ? OR c.batch_note LIKE ? OR c.code_hint = ?)");
    params.push(`%${keyword}%`, `%${keyword}%`, keyword.toUpperCase());
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return selectPage(db, {
    rowsSql: `
      SELECT c.id, c.code_hint AS codeHint, c.points, c.batch_no AS batchNo, c.batch_note AS batchNote,
        c.status, u.email AS redeemedEmail, c.redeemed_at AS redeemedAt, c.created_at AS createdAt
      FROM redeem_codes c
      LEFT JOIN users u ON u.id = c.redeemed_by
      ${where}
      ORDER BY c.id DESC
    `,
    countSql: `SELECT COUNT(*) AS total FROM redeem_codes c ${where}`,
    params,
    filters,
    itemKey: 'codes'
  });
}

function disableCode({ db, now, adminId, codeId }) {
  return runTransaction(db, () => {
    const result = db.prepare(`
      UPDATE redeem_codes SET status = 'disabled', disabled_at = ?
      WHERE id = ? AND status = 'active'
    `).run(now().toISOString(), codeId);
    if (result.changes !== 1) {
      throw conflict('兑换码不存在，或已被使用/作废', 'REDEEM_CODE_NOT_ACTIVE');
    }
    const row = db.prepare('SELECT code_hint, batch_no FROM redeem_codes WHERE id = ?').get(codeId);
    writeAudit(db, {
      adminId,
      action: 'redeem_code_disabled',
      targetType: 'redeem_code',
      targetId: String(codeId),
      detail: { codeHint: row.code_hint, batchNo: row.batch_no }
    });
    return { ok: true };
  });
}
