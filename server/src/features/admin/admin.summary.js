import { ORDER_STATUS_SQL } from './admin.queries.js';

export function getSummary(db) {
  return {
    users: getUserSummary(db),
    points: getPointsSummary(db),
    recharge: getRechargeSummary(db),
    process: getProcessSummary(db)
  };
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
