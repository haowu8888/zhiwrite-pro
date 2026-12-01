import { badRequest } from '../../shared/errors.js';

const ORDER_STATUS_SQL = `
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
      o.amount_cents AS amountCents, o.points, ${ORDER_STATUS_SQL} AS status,
      o.proof_file_path AS proofFilePath, o.expires_at AS expiresAt,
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

export function getSummary(db) {
  return {
    users: getUserSummary(db),
    points: getPointsSummary(db),
    recharge: getRechargeSummary(db),
    process: getProcessSummary(db)
  };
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

function selectPage(db, { rowsSql, countSql, params, filters, itemKey }) {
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

function getUserSummary(db) {
  const row = db.prepare('SELECT COUNT(*) AS total FROM users').get();
  return { total: row.total };
}

function getPointsSummary(db) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(points_balance), 0) AS totalBalance
    FROM users
  `).get();
  return { totalBalance: row.totalBalance };
}

function getRechargeSummary(db) {
  return {
    totalOrders: countRechargeOrders(db),
    byStatus: rowsToCounts(db.prepare(`
      SELECT ${ORDER_STATUS_SQL} AS status, COUNT(*) AS count
      FROM recharge_orders o
      GROUP BY ${ORDER_STATUS_SQL}
    `).all(), 'status')
  };
}

function getProcessSummary(db) {
  const byStatus = rowsToCounts(db.prepare(`
    SELECT status, COUNT(*) AS count
    FROM process_jobs
    GROUP BY status
  `).all(), 'status');
  const totalJobs = countProcessJobs(db);
  const succeeded = byStatus.succeeded || 0;
  return {
    totalJobs,
    byStatus,
    successRate: totalJobs ? succeeded / totalJobs : 0,
    consumedPoints: getConsumedPoints(db),
    averageDurationMs: getAverageDurationMs(db),
    failures: getFailureCounts(db)
  };
}

function getConsumedPoints(db) {
  return db.prepare(`
    SELECT COALESCE(SUM(charged_points), 0) AS total
    FROM process_jobs
  `).get().total;
}

function getAverageDurationMs(db) {
  const row = db.prepare(`
    SELECT COALESCE(AVG((julianday(completed_at) - julianday(created_at)) * 86400000), 0) AS ms
    FROM process_jobs
    WHERE completed_at IS NOT NULL
  `).get();
  return Math.round(row.ms);
}

function getFailureCounts(db) {
  return db.prepare(`
    SELECT COALESCE(error_message, '未知错误') AS message, COUNT(*) AS count
    FROM process_jobs
    WHERE status = 'failed'
    GROUP BY COALESCE(error_message, '未知错误')
    ORDER BY count DESC
    LIMIT 5
  `).all();
}

function countRechargeOrders(db) {
  return db.prepare('SELECT COUNT(*) AS total FROM recharge_orders').get().total;
}

function countProcessJobs(db) {
  return db.prepare('SELECT COUNT(*) AS total FROM process_jobs').get().total;
}

function rowsToCounts(rows, key) {
  return Object.fromEntries(rows.map((row) => [row[key], row.count]));
}
