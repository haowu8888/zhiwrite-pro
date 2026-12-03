export const RECHARGE_ORDERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS recharge_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    package_name TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    points INTEGER NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'unknown'
      CHECK (payment_method IN ('wechat', 'alipay', 'unknown')),
    proof_file_path TEXT,
    status TEXT NOT NULL DEFAULT 'pending_payment'
      CHECK (status IN ('pending_payment', 'proof_uploaded', 'paid', 'expired', 'approved', 'rejected')),
    reject_reason TEXT,
    reviewed_by INTEGER REFERENCES users(id),
    reviewed_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;

const ORDER_COLUMNS = Object.freeze([
  'id', 'order_no', 'user_id', 'package_name', 'amount_cents', 'points',
  'payment_method', 'proof_file_path', 'status', 'reject_reason', 'reviewed_by',
  'reviewed_at', 'expires_at', 'created_at', 'updated_at'
]);

export function migrateRechargeOrders(db) {
  const currentSchema = tableSchema(db, 'recharge_orders');
  if (currentSchema && (currentSchema.includes("'pending'") || !currentSchema.includes("'paid'"))) {
    if (tableSchema(db, 'recharge_orders_old')) {
      throw new Error('充值订单存在两个旧版表，请核对 recharge_orders 和 recharge_orders_old 后重试迁移');
    }
    db.exec('ALTER TABLE recharge_orders RENAME TO recharge_orders_old');
    db.exec(RECHARGE_ORDERS_SCHEMA);
  }
  if (!tableSchema(db, 'recharge_orders_old')) return;

  const legacyQuery = legacyOrdersQuery(db);
  ensureOrdersDoNotConflict(db, legacyQuery);
  db.exec(`
    WITH legacy_orders AS (${legacyQuery})
    INSERT INTO recharge_orders (${ORDER_COLUMNS.join(', ')})
    SELECT ${ORDER_COLUMNS.map((column) => `old.${column}`).join(', ')}
    FROM legacy_orders old
    WHERE NOT EXISTS (
      SELECT 1 FROM recharge_orders current
      WHERE current.id = old.id AND current.order_no = old.order_no
    );
    DROP TABLE recharge_orders_old;
  `);
}

function tableSchema(db, table) {
  return db.prepare(`
    SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?
  `).get(table)?.sql;
}

function legacyOrdersQuery(db) {
  const columns = db.prepare('PRAGMA table_info(recharge_orders_old)').all();
  const hasExpiry = columns.some((column) => column.name === 'expires_at');
  const projection = ORDER_COLUMNS.map((column) => {
    if (column === 'status') {
      return `CASE
        WHEN status = 'pending' AND proof_file_path IS NOT NULL THEN 'proof_uploaded'
        WHEN status = 'pending' THEN 'pending_payment'
        ELSE status
      END AS status`;
    }
    if (column === 'expires_at' && !hasExpiry) return 'NULL AS expires_at';
    return column;
  });
  return `SELECT ${projection.join(', ')} FROM recharge_orders_old`;
}

function ensureOrdersDoNotConflict(db, legacyQuery) {
  const differences = ORDER_COLUMNS.map((column) => `current.${column} IS NOT old.${column}`);
  const conflict = db.prepare(`
    WITH legacy_orders AS (${legacyQuery})
    SELECT old.id, old.order_no AS orderNo
    FROM legacy_orders old
    JOIN recharge_orders current
      ON current.id = old.id OR current.order_no = old.order_no
    WHERE ${differences.join(' OR ')}
    LIMIT 1
  `).get();
  if (conflict) {
    throw new Error(`充值订单迁移冲突: 订单 ${conflict.orderNo} (id=${conflict.id}) 在新旧表中内容不同，请核对后重试迁移`);
  }
}
