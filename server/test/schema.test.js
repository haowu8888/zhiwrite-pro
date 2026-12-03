import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { migrate } from '../src/db/migrate.js';
import { RECHARGE_ORDERS_SCHEMA } from '../src/db/recharge-migration.js';

const LARGE_PACKAGE_BYTES = 256 * 1024;
const MIGRATION_PAGE_ALLOWANCE = 4;
const LEGACY_ORDERS_SCHEMA = `
  CREATE TABLE recharge_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    package_name TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    points INTEGER NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'unknown',
    proof_file_path TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'approved', 'rejected')),
    reject_reason TEXT,
    reviewed_by INTEGER REFERENCES users(id),
    reviewed_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;

function legacyDatabase(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  migrate(db);
  db.exec('DROP TABLE recharge_orders');
  db.exec(LEGACY_ORDERS_SCHEMA);
  db.prepare("INSERT INTO users (id, email, role) VALUES (1, 'migration@test.local', 'admin')").run();
  return db;
}

function insertOrder(db, options) {
  const {
    id, status = 'pending', paymentMethod = 'wechat', proof = null,
    packageName = 'legacy package'
  } = options;
  db.prepare(`
    INSERT INTO recharge_orders
      (id, order_no, user_id, package_name, amount_cents, points, payment_method, proof_file_path, status)
    VALUES (?, ?, 1, ?, 100, 10, ?, ?, ?)
  `).run(id, `ORDER-${id}`, packageName, paymentMethod, proof, status);
}

function orderTableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function assertLegacyOrderPreserved(db) {
  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'recharge_orders'").get().sql;
  assert.match(schema, /'pending'/);
  assert.equal(orderTableExists(db, 'recharge_orders_old'), false);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM recharge_orders').get().count, 1);
}

test('migration creates required tables', () => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'zw-schema-')), 'app.sqlite');
  const db = openDatabase(dbPath);

  migrate(db);

  const rows = db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table'
    ORDER BY name
  `).all();
  const names = rows.map((row) => row.name);

  assert.deepEqual(
    ['email_codes', 'point_ledger', 'process_jobs', 'recharge_orders', 'users']
      .every((name) => names.includes(name)),
    true
  );

  db.close();
});

test('legacy recharge migration preserves order identity and converts payment states idempotently', (t) => {
  const db = legacyDatabase(t);
  insertOrder(db, { id: 1 });
  insertOrder(db, { id: 2, proof: 'proof.png' });

  migrate(db);
  migrate(db);

  const orders = db.prepare('SELECT id, order_no AS orderNo, status, points FROM recharge_orders ORDER BY id').all();
  assert.deepEqual(orders.map((order) => ({ ...order })), [
    { id: 1, orderNo: 'ORDER-1', status: 'pending_payment', points: 10 },
    { id: 2, orderNo: 'ORDER-2', status: 'proof_uploaded', points: 10 }
  ]);
  assert.equal(orderTableExists(db, 'recharge_orders_old'), false);
});

test('migration restores an interrupted rename when only the old recharge table remains', (t) => {
  const db = legacyDatabase(t);
  insertOrder(db, { id: 1 });
  db.exec('ALTER TABLE recharge_orders RENAME TO recharge_orders_old');

  migrate(db);

  assert.equal(db.prepare('SELECT status FROM recharge_orders').get().status, 'pending_payment');
  assert.equal(orderTableExists(db, 'recharge_orders_old'), false);
});

test('interrupted migration restores legacy orders created before the expiry column was added', (t) => {
  const db = legacyDatabase(t);
  insertOrder(db, { id: 1 });
  db.exec('ALTER TABLE recharge_orders DROP COLUMN expires_at');
  db.exec('ALTER TABLE recharge_orders RENAME TO recharge_orders_old');

  migrate(db);

  const order = db.prepare('SELECT id, status, expires_at AS expiresAt FROM recharge_orders').get();
  assert.deepEqual({ ...order }, { id: 1, status: 'pending_payment', expiresAt: null });
  assert.equal(orderTableExists(db, 'recharge_orders_old'), false);
});

test('migration merges interrupted old and new tables while preserving identical copies and new orders', (t) => {
  const db = legacyDatabase(t);
  insertOrder(db, { id: 1 });
  insertOrder(db, { id: 2, status: 'approved' });
  db.exec('ALTER TABLE recharge_orders RENAME TO recharge_orders_old');
  db.exec(RECHARGE_ORDERS_SCHEMA);
  db.exec('INSERT INTO recharge_orders SELECT * FROM recharge_orders_old WHERE id = 2');
  insertOrder(db, { id: 3, status: 'pending_payment', packageName: 'new package' });

  migrate(db);
  migrate(db);

  const orders = db.prepare('SELECT id, status, package_name AS packageName FROM recharge_orders ORDER BY id').all();
  assert.deepEqual(orders.map((order) => ({ ...order })), [
    { id: 1, status: 'pending_payment', packageName: 'legacy package' },
    { id: 2, status: 'approved', packageName: 'legacy package' },
    { id: 3, status: 'pending_payment', packageName: 'new package' }
  ]);
  assert.equal(orderTableExists(db, 'recharge_orders_old'), false);
});

test('migration exposes conflicting order copies and preserves both tables for resolution', (t) => {
  const db = legacyDatabase(t);
  insertOrder(db, { id: 1 });
  db.exec('ALTER TABLE recharge_orders RENAME TO recharge_orders_old');
  db.exec(RECHARGE_ORDERS_SCHEMA);
  insertOrder(db, { id: 1, status: 'approved', packageName: 'changed package' });

  assert.throws(() => migrate(db), /充值订单迁移冲突.*ORDER-1/);

  assert.equal(db.prepare('SELECT status FROM recharge_orders_old').get().status, 'pending');
  assert.equal(db.prepare('SELECT package_name FROM recharge_orders').get().package_name, 'changed package');
  assert.equal(db.isTransaction, false);
});

test('a failed legacy row copy rolls back the complete migration and can be retried', (t) => {
  const db = legacyDatabase(t);
  insertOrder(db, { id: 1, paymentMethod: 'unsupported' });

  assert.throws(() => migrate(db), /CHECK constraint failed/);
  assertLegacyOrderPreserved(db);

  db.exec("UPDATE recharge_orders SET payment_method = 'wechat'");
  migrate(db);
  assert.equal(db.prepare('SELECT status FROM recharge_orders').get().status, 'pending_payment');
});

test('disk-full auto-rollback preserves the original error, orders and retryability', (t) => {
  const db = legacyDatabase(t);
  insertOrder(db, { id: 1, packageName: 'x'.repeat(LARGE_PACKAGE_BYTES) });
  const originalMaxPages = db.prepare('PRAGMA max_page_count').get().max_page_count;
  const currentPages = db.prepare('PRAGMA page_count').get().page_count;
  db.exec(`PRAGMA max_page_count = ${currentPages + MIGRATION_PAGE_ALLOWANCE}`);

  assert.throws(() => migrate(db), /database or disk is full/);
  assertLegacyOrderPreserved(db);
  assert.equal(db.isTransaction, false);

  db.exec(`PRAGMA max_page_count = ${originalMaxPages}`);
  migrate(db);
  assert.equal(db.prepare('SELECT length(package_name) AS length FROM recharge_orders').get().length, LARGE_PACKAGE_BYTES);
});

test('migration removes the retired detection feature only when it holds no records', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  migrate(db);
  db.exec('CREATE TABLE detections (id INTEGER PRIMARY KEY, user_id INTEGER)');
  db.prepare("INSERT INTO app_settings (key, value_json) VALUES ('zhuque', '{\"apiKey\":\"zq\"}')").run();
  migrate(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE name = 'detections'").get().total, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM app_settings WHERE key = 'zhuque'").get().total, 0);

  db.exec('CREATE TABLE detections (id INTEGER PRIMARY KEY, user_id INTEGER)');
  db.prepare('INSERT INTO detections (user_id) VALUES (1)').run();
  assert.throws(() => migrate(db), /detections 表还有 1 条检测记录/);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM detections').get().total, 1);
});
