import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './connection.js';
import { runTransaction } from './transaction.js';
import { migrateRechargeOrders, RECHARGE_ORDERS_SCHEMA } from './recharge-migration.js';

dotenv.config();

const BASE_SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
      points_balance INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS email_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS auth_send_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      ip TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS point_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      type TEXT NOT NULL CHECK (type IN ('grant', 'recharge', 'consume', 'refund', 'adjust')),
      points INTEGER NOT NULL,
      balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
      related_id TEXT,
      note TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    ${RECHARGE_ORDERS_SCHEMA}

    CREATE TABLE IF NOT EXISTS process_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      input_chars INTEGER NOT NULL,
      charged_points INTEGER NOT NULL DEFAULT 0,
      input_preview TEXT,
      output_preview TEXT,
      status TEXT NOT NULL CHECK (status IN ('processing', 'succeeded', 'failed', 'partial')),
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      detail_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
`;

export function migrate(db) {
  return runTransaction(db, () => {
    db.exec(BASE_SCHEMA_SQL);
    addColumnIfMissing(db, 'users', 'password_hash', 'TEXT');
    addColumnIfMissing(db, 'email_codes', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing(db, 'recharge_orders', 'expires_at', 'TEXT');
    addColumnIfMissing(db, 'process_jobs', 'input_text', 'TEXT');
    addColumnIfMissing(db, 'process_jobs', 'output_text', 'TEXT');
    addColumnIfMissing(db, 'process_jobs', 'options_json', 'TEXT');
    addColumnIfMissing(db, 'process_jobs', 'input_preview', 'TEXT');
    addColumnIfMissing(db, 'process_jobs', 'output_preview', 'TEXT');
    migrateRechargeOrders(db);
    migrateSingleAdmin(db);
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS one_processing_job_per_user
      ON process_jobs(user_id)
      WHERE status = 'processing';
    `);
  });
}

// 全站只有一个管理员：第一个注册的账号。旧版无密码的本地管理员无法登录，降为普通用户让出名额。
function migrateSingleAdmin(db) {
  db.exec(`
    UPDATE users SET role = 'user', updated_at = CURRENT_TIMESTAMP
    WHERE role = 'admin' AND password_hash IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS single_admin ON users(role) WHERE role = 'admin';
  `);
}

function addColumnIfMissing(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const dbPath = process.env.DATABASE_PATH || './data/app.sqlite';
  const db = openDatabase(dbPath);
  migrate(db);
  db.close();
  console.log(`Migrated database: ${dbPath}`);
}
