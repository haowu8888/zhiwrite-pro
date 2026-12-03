import crypto from 'node:crypto';
import { runTransaction } from '../../db/transaction.js';
import { badRequest, conflict } from '../../shared/errors.js';
import {
  buildEpaySubmitUrl,
  EPAY_SUCCESS_STATUS,
  EPAY_TYPE_TO_METHOD,
  parseYuanToCents,
  verifyEpaySignature
} from '../payment/epay.client.js';

const ORDER_EXPIRES_HOURS = 24;
const MS_PER_HOUR = 60 * 60 * 1000;
const ORDER_SELECT_COLUMNS = `
  id, order_no AS orderNo, package_name AS packageName,
  amount_cents AS amountCents, points, payment_method AS paymentMethod,
  external_trade_no AS externalTradeNo, status,
  reject_reason AS rejectReason, expires_at AS expiresAt,
  paid_at AS paidAt, created_at AS createdAt
`;

function createOrderNo() {
  return `ZW${Date.now()}${crypto.randomInt(1000, 9999)}`;
}

function visibleStatus(status, expiresAt, nowMs) {
  if (
    ['pending_payment', 'proof_uploaded'].includes(status)
    && expiresAt
    && new Date(expiresAt).getTime() < nowMs
  ) {
    return 'expired';
  }
  return status;
}

export function createRechargeService({
  db, pointsService, paymentSettings, packageSettings, epayClient, logger, now = () => new Date()
}) {
  const formatOrder = (order) => (order
    ? { ...order, status: visibleStatus(order.status, order.expiresAt, now().getTime()) }
    : order);

  const getOrderForUser = ({ userId, orderId }) => formatOrder(db.prepare(`
    SELECT ${ORDER_SELECT_COLUMNS}
    FROM recharge_orders
    WHERE id = ? AND user_id = ?
  `).get(orderId, userId));

  const completeOrderFromGateway = ({ orderNo, tradeNo, amountCents, paymentMethod }) => runTransaction(db, () => {
    const order = db.prepare('SELECT * FROM recharge_orders WHERE order_no = ?').get(orderNo);
    if (!order) throw badRequest('充值订单不存在', 'ORDER_NOT_FOUND');
    if (amountCents === null || amountCents !== order.amount_cents) {
      throw badRequest('支付金额与订单金额不一致', 'PAYMENT_AMOUNT_MISMATCH');
    }
    if (order.status === 'paid' || order.status === 'approved') {
      return { credited: false, order };
    }
    if (order.status !== 'pending_payment' && order.status !== 'expired') {
      throw conflict('订单当前状态不允许自动入账', 'ORDER_STATUS_CONFLICT');
    }
    const result = db.prepare(`
      UPDATE recharge_orders
      SET status = 'paid',
          payment_method = COALESCE(?, payment_method),
          external_trade_no = COALESCE(?, external_trade_no),
          paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status IN ('pending_payment', 'expired')
    `).run(paymentMethod || null, tradeNo || null, order.id);
    if (result.changes !== 1) {
      return { credited: false, order: db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(order.id) };
    }
    pointsService.creditPoints({
      userId: order.user_id,
      points: order.points,
      type: 'recharge',
      relatedId: String(order.id),
      note: `在线充值 ${order.order_no}`
    });
    return { credited: true, order: db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(order.id) };
  });

  return {
    listPackages() {
      return packageSettings.list();
    },

    getClientConfig() {
      return paymentSettings.getClientConfig();
    },

    createOrder({ userId, packageId, paymentMethod }) {
      const pkg = packageSettings.find(packageId);
      if (!pkg) throw badRequest('充值套餐已更新，请刷新充值窗口后重新选择', 'PACKAGE_NOT_FOUND');
      const settings = paymentSettings.requireSettings();
      const method = resolvePaymentMethod(paymentMethod, settings.channels);
      const expiresAt = new Date(now().getTime() + ORDER_EXPIRES_HOURS * MS_PER_HOUR).toISOString();
      const result = db.prepare(`
        INSERT INTO recharge_orders
          (order_no, user_id, package_name, amount_cents, points, payment_method, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(createOrderNo(), userId, pkg.name, pkg.amountCents, pkg.points, method, expiresAt);
      const order = getOrderForUser({ userId, orderId: Number(result.lastInsertRowid) });
      const payUrl = buildEpaySubmitUrl({
        settings, order, paymentMethod: method, publicBaseUrl: settings.effectivePublicUrl
      });
      return { order, payUrl };
    },

    getOrderForUser,

    listOrders(userId) {
      const orders = db.prepare(`
        SELECT ${ORDER_SELECT_COLUMNS}
        FROM recharge_orders
        WHERE user_id = ?
        ORDER BY id DESC
      `).all(userId);
      return orders.map(formatOrder);
    },

    getPayUrl({ userId, orderId, paymentMethod }) {
      const order = getOrderForUser({ userId, orderId });
      if (!order || order.status !== 'pending_payment') {
        throw badRequest('充值订单不存在、已过期或不可继续支付', 'ORDER_NOT_PAYABLE');
      }
      const settings = paymentSettings.requireSettings();
      const method = resolvePaymentMethod(paymentMethod || order.paymentMethod, settings.channels);
      if (method !== order.paymentMethod) {
        db.prepare('UPDATE recharge_orders SET payment_method = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(method, order.id);
      }
      const updated = getOrderForUser({ userId, orderId });
      const payUrl = buildEpaySubmitUrl({
        settings, order: updated, paymentMethod: method, publicBaseUrl: settings.effectivePublicUrl
      });
      return { order: updated, payUrl };
    },

    handleEpayCallback(params) {
      const settings = paymentSettings.getSettings();
      if (!settings) return { ok: false, reason: 'PAYMENT_NOT_CONFIGURED' };
      if (!verifyEpaySignature(params, settings.key)) {
        return { ok: false, reason: 'INVALID_SIGNATURE' };
      }
      if (String(params.pid || '') !== settings.pid) {
        return { ok: false, reason: 'PID_MISMATCH' };
      }
      if (String(params.trade_status || '') !== EPAY_SUCCESS_STATUS) {
        return { ok: false, reason: 'NOT_PAID' };
      }
      const orderNo = String(params.out_trade_no || '').trim();
      const tradeNo = String(params.trade_no || '').trim();
      const amountCents = parseYuanToCents(params.money);
      const paymentMethod = EPAY_TYPE_TO_METHOD[String(params.type || '').toLowerCase()] || null;
      try {
        const result = completeOrderFromGateway({ orderNo, tradeNo, amountCents, paymentMethod });
        return { ok: true, orderNo, credited: result.credited };
      } catch (error) {
        logger?.error?.({ event: 'epay_callback_rejected', orderNo, code: error.code, message: error.message });
        return { ok: false, orderNo, reason: error.code || 'CALLBACK_ERROR' };
      }
    },

    async syncOrder({ userId, orderId }) {
      const order = getOrderForUser({ userId, orderId });
      if (!order) throw badRequest('充值订单不存在', 'ORDER_NOT_FOUND');
      if (order.status === 'paid' || order.status === 'approved') {
        return { order, synced: true, pointsBalance: pointsService.getBalance(userId) };
      }
      if (order.status !== 'pending_payment' && order.status !== 'expired') {
        return { order, synced: false, pointsBalance: pointsService.getBalance(userId) };
      }
      const settings = paymentSettings.requireSettings();
      const remote = await epayClient.queryOrder({ settings, orderNo: order.orderNo });
      if (remote.paid) {
        completeOrderFromGateway({
          orderNo: order.orderNo,
          tradeNo: remote.tradeNo,
          amountCents: remote.amountCents,
          paymentMethod: remote.paymentMethod === 'unknown' ? null : remote.paymentMethod
        });
      }
      const latest = getOrderForUser({ userId, orderId });
      return {
        order: latest,
        synced: latest.status === 'paid' || latest.status === 'approved',
        pointsBalance: pointsService.getBalance(userId)
      };
    }
  };
}

function resolvePaymentMethod(raw, enabledChannels) {
  const method = String(raw || enabledChannels[0] || '').trim();
  if (!enabledChannels.includes(method)) {
    throw badRequest('付款方式不允许或当前未启用', 'PAYMENT_METHOD_INVALID');
  }
  return method;
}
