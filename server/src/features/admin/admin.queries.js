import { badRequest } from '../../shared/errors.js';

export const ORDER_STATUS_SQL = `
  CASE
    WHEN o.status IN ('pending_payment', 'proof_uploaded')
      AND o.expires_at IS NOT NULL
      AND julianday(o.expires_at) < julianday('now')
    THEN 'expired'
    ELSE o.status
  END
`;

export function listRechargeOrders(db, filters = {}) {
  const { where, params } = buildOrderFilters(filters);
  return db.prepare(buildRechargeOrdersSql(where)).all(...params);
}

export function pageRechargeOrders(db, filters = {}) {
  const { where, params } = buildOrderFilters(filters);
  return selectPage(db, {
    rowsSql: buildRechargeOrdersSql(where),
    countSql: buildRechargeOrdersCountSql(where),
    params,
    filters,
    itemKey: 'orders'
  });
}

function buildRechargeOrdersSql(where) {
  return `
    SELECT o.id, o.order_no AS orderNo, u.email, o.package_name AS packageName,
      o.amount_cents AS amountCents, o.points, o.payment_method AS paymentMethod,
      o.external_trade_no AS externalTradeNo, ${ORDER_STATUS_SQL} AS status,
      o.paid_at AS paidAt, o.expires_at AS expiresAt,
      o.created_at AS createdAt
    FROM recharge_orders o
    JOIN users u ON u.id = o.user_id
    ${where}
    ORDER BY o.id DESC
  `;
}

function buildRechargeOrdersCountSql(where) {
  return `
    SELECT COUNT(*) AS total
    FROM recharge_orders o
    JOIN users u ON u.id = o.user_id
    ${where}
  `;
}

export function listUsers(db, filters = {}) {
  const { where, params } = buildUserFilters(filters);
  return db.prepare(buildUsersSql(where)).all(...params);
}

export function pageUsers(db, filters = {}) {
  const { where, params } = buildUserFilters(filters);
  return selectPage(db, {
    rowsSql: buildUsersSql(where),
    countSql: buildUsersCountSql(where),
    params,
    filters,
    itemKey: 'users'
  });
}

function buildUsersSql(where) {
  return `
    SELECT id, email, role, points_balance AS pointsBalance,
      created_at AS createdAt
    FROM users
    ${where}
    ORDER BY id DESC
  `;
}

function buildUsersCountSql(where) {
  return `SELECT COUNT(*) AS total FROM users ${where}`;
}

export function listPointLedger(db, filters = {}) {
  const { where, params } = buildLedgerFilters(filters);
  return db.prepare(buildLedgerSql(where)).all(...params);
}

export function pagePointLedger(db, filters = {}) {
  const { where, params } = buildLedgerFilters(filters);
  return selectPage(db, {
    rowsSql: buildLedgerSql(where),
    countSql: buildLedgerCountSql(where),
    params,
    filters,
    itemKey: 'items'
  });
}

function buildLedgerSql(where) {
  return `
    SELECT l.id, u.email, l.type, l.points,
      l.balance_after AS balanceAfter, l.related_id AS relatedId,
      l.note, l.created_at AS createdAt
    FROM point_ledger l
    JOIN users u ON u.id = l.user_id
    ${where}
    ORDER BY l.id DESC
  `;
}

function buildLedgerCountSql(where) {
  return `
    SELECT COUNT(*) AS total
    FROM point_ledger l
    JOIN users u ON u.id = l.user_id
    ${where}
  `;
}

export function pageAuditLogs(db, filters = {}) {
  return selectPage(db, {
    rowsSql: `
      SELECT a.id, u.email AS adminEmail, a.action, a.target_type AS targetType,
        a.target_id AS targetId, a.detail_json AS detailJson, a.created_at AS createdAt
      FROM audit_logs a
      JOIN users u ON u.id = a.admin_id
      ORDER BY a.id DESC
    `,
    countSql: 'SELECT COUNT(*) AS total FROM audit_logs',
    params: [],
    filters,
    itemKey: 'items'
  });
}

function buildOrderFilters(filters) {
  const conditions = [];
  const params = [];
  if (filters.status) {
    conditions.push(`${ORDER_STATUS_SQL} = ?`);
    params.push(filters.status);
  }
  if (filters.email) {
    conditions.push('u.email LIKE ?');
    params.push(`%${String(filters.email).toLowerCase()}%`);
  }
  return buildWhere(conditions, params);
}

function buildUserFilters(filters) {
  const conditions = [];
  const params = [];
  if (filters.email) {
    conditions.push('email LIKE ?');
    params.push(`%${String(filters.email).toLowerCase()}%`);
  }
  return buildWhere(conditions, params);
}

function buildLedgerFilters(filters) {
  const conditions = [];
  const params = [];
  if (filters.email) {
    conditions.push('u.email LIKE ?');
    params.push(`%${String(filters.email).toLowerCase()}%`);
  }
  if (filters.type) {
    conditions.push('l.type = ?');
    params.push(String(filters.type));
  }
  return buildWhere(conditions, params);
}

function buildWhere(conditions, params) {
  return {
    where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
    params
  };
}

export function selectPage(db, { rowsSql, countSql, params, filters, itemKey }) {
  const pagination = parsePagination(filters);
  const rows = db.prepare(`${rowsSql} LIMIT ? OFFSET ?`).all(
    ...params,
    pagination.limit,
    pagination.offset
  );
  const total = db.prepare(countSql).get(...params).total;
  return {
    [itemKey]: rows,
    meta: { total, limit: pagination.limit, offset: pagination.offset }
  };
}

function parsePagination(filters) {
  return {
    limit: parsePositiveInteger(filters.limit, 50),
    offset: parseNonNegativeInteger(filters.offset, 0)
  };
}

function parsePositiveInteger(value, fallback) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw badRequest('limit 必须是正整数');
  }
  return number;
}

function parseNonNegativeInteger(value, fallback) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw badRequest('offset 必须是非负整数');
  }
  return number;
}
