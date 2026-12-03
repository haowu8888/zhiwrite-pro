import { runTransaction } from '../../db/transaction.js';
import { badRequest } from '../../shared/errors.js';
import { getSummary } from './admin.summary.js';
import {
  listPointLedger,
  pagePointLedger,
  pageRechargeOrders,
  pageUsers,
  listRechargeOrders,
  listUsers,
  pageAuditLogs
} from './admin.queries.js';

export function createAdminService({ db, pointsService, authService }) {
  return {
    listRechargeOrders: (filters = {}) => listRechargeOrders(db, filters),
    pageRechargeOrders: (filters = {}) => pageRechargeOrders(db, filters),
    listUsers: (filters = {}) => listUsers(db, filters),
    pageUsers: (filters = {}) => pageUsers(db, filters),
    listPointLedger: (filters = {}) => listPointLedger(db, filters),
    pagePointLedger: (filters = {}) => pagePointLedger(db, filters),
    exportRechargeOrdersCsv: (filters = {}) => listRechargeOrders(db, filters),
    exportUsersCsv: (filters = {}) => listUsers(db, filters),
    exportPointLedgerCsv: (filters = {}) => listPointLedger(db, filters),
    getSummary: () => getSummary(db),
    adjustPoints: (input) => adjustPoints({ ...input, db, pointsService }),
    pageAuditLogs: (filters = {}) => pageAuditLogs(db, filters),
    resetPassword: (input) => resetPassword({ ...input, db, authService })
  };
}

function adjustPoints({ db, pointsService, userId, adminId, points, reason }) {
  const cleanReason = requireReason(reason, '调账原因不能为空');
  return runTransaction(db, () => {
    const balance = pointsService.adjustPoints({
      userId,
      points: Number(points),
      relatedId: `admin:${adminId}`,
      note: cleanReason
    });
    writeAudit(db, {
      adminId,
      action: 'points_adjusted',
      targetType: 'user',
      targetId: String(userId),
      detail: { points: Number(points), reason: cleanReason, balance }
    });
    return { ok: true, pointsBalance: balance };
  });
}

async function resetPassword({ db, authService, userId, adminId, password }) {
  await authService.resetPassword({ userId, password });
  writeAudit(db, {
    adminId,
    action: 'password_reset',
    targetType: 'user',
    targetId: String(userId),
    detail: {}
  });
  return { ok: true };
}

function requireReason(reason, message) {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    throw badRequest(message);
  }
  return cleanReason;
}

export function writeAudit(db, { adminId, action, targetType, targetId, detail }) {
  db.prepare(`
    INSERT INTO audit_logs (admin_id, action, target_type, target_id, detail_json)
    VALUES (?, ?, ?, ?, ?)
  `).run(adminId, action, targetType, targetId, JSON.stringify(detail));
}
