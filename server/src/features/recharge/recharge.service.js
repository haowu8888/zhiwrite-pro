import crypto from 'node:crypto';
import { runTransaction } from '../../db/transaction.js';
import { badRequest } from '../../shared/errors.js';
import { findPackage, RECHARGE_PACKAGES } from './recharge.packages.js';

const ORDER_EXPIRES_HOURS = 24;
const ALLOWED_PAYMENT_METHODS = new Set(['wechat', 'alipay', 'unknown']);

function createOrderNo() {
  return `ZW${Date.now()}${crypto.randomInt(1000, 9999)}`;
}

function visibleStatus(status, expiresAt) {
  if (
    ['pending_payment', 'proof_uploaded'].includes(status)
    && expiresAt
    && new Date(expiresAt).getTime() < Date.now()
  ) {
    return 'expired';
  }
  return status;
}

export function createRechargeService({ db }) {
  return {
    listPackages() {
      return RECHARGE_PACKAGES;
    },

    createOrder({ userId, packageId }) {
      const pkg = findPackage(packageId);
      if (!pkg) {
        throw badRequest('充值套餐不存在');
      }
      const result = db.prepare(`
        INSERT INTO recharge_orders
          (order_no, user_id, package_name, amount_cents, points, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        createOrderNo(),
        userId,
        pkg.name,
        pkg.amountCents,
        pkg.points,
        new Date(Date.now() + ORDER_EXPIRES_HOURS * 60 * 60 * 1000).toISOString()
      );

      return this.getOrderForUser({ userId, orderId: Number(result.lastInsertRowid) });
    },

    getOrderForUser({ userId, orderId }) {
      const order = db.prepare(`
        SELECT id, order_no AS orderNo, package_name AS packageName,
          amount_cents AS amountCents, points,
          proof_file_path IS NOT NULL AS hasProof, status,
          reject_reason AS rejectReason, expires_at AS expiresAt,
          created_at AS createdAt
        FROM recharge_orders
        WHERE id = ? AND user_id = ?
      `).get(orderId, userId);
      return order ? { ...order, status: visibleStatus(order.status, order.expiresAt) } : order;
    },

    listOrders(userId) {
      const orders = db.prepare(`
        SELECT id, order_no AS orderNo, package_name AS packageName,
          amount_cents AS amountCents, points,
          proof_file_path IS NOT NULL AS hasProof, status,
          reject_reason AS rejectReason, expires_at AS expiresAt,
          created_at AS createdAt
        FROM recharge_orders
        WHERE user_id = ?
        ORDER BY id DESC
      `).all(userId);
      return orders.map((order) => ({
        ...order,
        status: visibleStatus(order.status, order.expiresAt)
      }));
    },

    assertProofUploadAllowed({ userId, orderId }) {
      const order = this.getOrderForUser({ userId, orderId });
      if (!order || order.status !== 'pending_payment') {
        throw badRequest('充值订单不存在、已过期或不可上传凭证');
      }
    },

    attachProof({ userId, orderId, filePath, paymentMethod }) {
      const method = normalizePaymentMethod(paymentMethod);
      return runTransaction(db, () => {
        const result = db.prepare(`
          UPDATE recharge_orders
          SET proof_file_path = ?, payment_method = ?, status = 'proof_uploaded',
            updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND user_id = ? AND status = 'pending_payment'
            AND (expires_at IS NULL OR julianday(expires_at) >= julianday(?))
        `).run(filePath, method, orderId, userId, new Date().toISOString());
        if (result.changes !== 1) {
          throw badRequest('充值订单不存在、已过期或不可上传凭证');
        }
        return this.getOrderForUser({ userId, orderId });
      });
    }
  };
}

function normalizePaymentMethod(paymentMethod) {
  const method = paymentMethod || 'unknown';
  if (!ALLOWED_PAYMENT_METHODS.has(method)) {
    throw badRequest('付款方式不允许', 'PAYMENT_METHOD_INVALID');
  }
  return method;
}
