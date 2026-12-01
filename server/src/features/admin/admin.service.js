import { isAbsolute, relative, resolve } from 'node:path';
import { runTransaction } from '../../db/transaction.js';
import { badRequest, conflict, forbidden } from '../../shared/errors.js';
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

export function createAdminService({ db, config, pointsService, authService }) {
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
    approveOrder: (input) => approveOrder({ ...input, db, pointsService }),
    rejectOrder: (input) => rejectOrder({ ...input, db }),
    adjustPoints: (input) => adjustPoints({ ...input, db, pointsService }),
    pageAuditLogs: (filters = {}) => pageAuditLogs(db, filters),
    resetPassword: (input) => resetPassword({ ...input, db, authService }),
    getProofPath: (orderId) => getProofPath({ db, config, orderId })
  };
}

function approveOrder({ db, pointsService, orderId, adminId }) {
  runTransaction(db, () => approveOrderInTransaction({ db, pointsService, orderId, adminId }));
  return { ok: true };
}

function approveOrderInTransaction({ db, pointsService, orderId, adminId }) {
  const order = getRechargeOrder(db, orderId);
  ensureOrderCanApprove(order);
  markOrderApproved({ db, orderId, adminId });
  creditRechargePoints({ pointsService, order });
  writeAudit(db, {
    adminId,
    action: 'recharge_approved',
    targetType: 'recharge_order',
    targetId: String(order.id),
    detail: { orderNo: order.order_no, points: order.points }
  });
}

function rejectOrder({ db, orderId, adminId, reason }) {
  const cleanReason = requireReason(reason, '拒绝原因不能为空');
  return runTransaction(db, () => {
    const result = db.prepare(`
      UPDATE recharge_orders
      SET status = 'rejected', reject_reason = ?, reviewed_by = ?,
        reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status IN ('pending_payment', 'proof_uploaded')
    `).run(cleanReason, adminId, orderId);
    if (result.changes === 0) {
      throw conflict('充值订单不存在或已审核');
    }
    writeAudit(db, {
      adminId,
      action: 'recharge_rejected',
      targetType: 'recharge_order',
      targetId: String(orderId),
      detail: { reason: cleanReason }
    });
    return { ok: true };
  });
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

function getProofPath({ db, config, orderId }) {
  const order = db.prepare(`
    SELECT proof_file_path AS proofFilePath
    FROM recharge_orders
    WHERE id = ?
  `).get(orderId);
  if (!order?.proofFilePath) {
    throw badRequest('付款截图不存在');
  }
  return resolveProofPath(config.uploadDir, order.proofFilePath);
}

function resolveProofPath(uploadDir, proofFilePath) {
  const base = resolve(uploadDir);
  const target = resolve(proofFilePath);
  const pathFromBase = relative(base, target);
  if (pathFromBase.startsWith('..') || isAbsolute(pathFromBase)) {
    throw forbidden('付款截图路径不允许访问', 'PROOF_PATH_FORBIDDEN');
  }
  return target;
}

function getRechargeOrder(db, orderId) {
  const order = db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(orderId);
  if (!order) {
    throw badRequest('充值订单不存在');
  }
  return order;
}

function ensureOrderCanApprove(order) {
  if (order.expires_at && new Date(order.expires_at).getTime() < Date.now()) {
    throw badRequest('充值订单已过期，不能审核通过');
  }
  if (!order.proof_file_path) {
    throw badRequest('付款截图缺失，不能审核通过');
  }
  if (order.status !== 'proof_uploaded') {
    throw conflict('充值订单已审核，不能重复处理');
  }
}

function markOrderApproved({ db, orderId, adminId }) {
  db.prepare(`
    UPDATE recharge_orders
    SET status = 'approved', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(adminId, orderId);
}

function creditRechargePoints({ pointsService, order }) {
  pointsService.creditPoints({
    userId: order.user_id,
    points: order.points,
    type: 'recharge',
    relatedId: String(order.id),
    note: `充值订单 ${order.order_no}`
  });
}

function requireReason(reason, message) {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    throw badRequest(message);
  }
  return cleanReason;
}

function writeAudit(db, { adminId, action, targetType, targetId, detail }) {
  db.prepare(`
    INSERT INTO audit_logs (admin_id, action, target_type, target_id, detail_json)
    VALUES (?, ?, ?, ?, ?)
  `).run(adminId, action, targetType, targetId, JSON.stringify(detail));
}
