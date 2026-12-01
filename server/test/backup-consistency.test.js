import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { backupData, pruneOldBackups } from '../src/ops/backup.js';

const RETENTION_TEST_DAYS = 1;
const OLD_BACKUP_TIME = new Date('2000-01-01T00:00:00.000Z');

function backupFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'zw-backup-consistency-'));
  const databasePath = join(root, 'app.sqlite');
  const db = openDatabase(databasePath);
  t.after(() => db.close());
  db.exec('CREATE TABLE backup_probe (id INTEGER PRIMARY KEY); PRAGMA wal_checkpoint(TRUNCATE);');
  return {
    db,
    options: {
      databasePath,
      uploadDir: join(root, 'uploads'),
      backupRoot: join(root, 'backups'),
      retentionDays: 0
    }
  };
}

function readBackupRows(targetDir) {
  const db = new DatabaseSync(join(targetDir, 'app.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    return db.prepare('SELECT id FROM backup_probe ORDER BY id').all().map((row) => row.id);
  } finally {
    db.close();
  }
}

test('online backup preserves committed WAL records and excludes uncommitted writes', async (t) => {
  const { db, options } = backupFixture(t);
  db.exec('INSERT INTO backup_probe VALUES (1); BEGIN IMMEDIATE; INSERT INTO backup_probe VALUES (2);');

  const result = await backupData(options);

  assert.deepEqual(readBackupRows(result.targetDir), [1]);
  assert.equal(db.isTransaction, true);
  db.exec('ROLLBACK');
  assert.deepEqual(db.prepare('SELECT id FROM backup_probe').all().map((row) => row.id), [1]);
});

test('online backup copies uploads and concurrent backups use distinct directories', async (t) => {
  const { db, options } = backupFixture(t);
  db.exec('INSERT INTO backup_probe VALUES (1)');
  mkdirSync(options.uploadDir);
  writeFileSync(join(options.uploadDir, 'proof.png'), 'uploaded proof');

  const results = await Promise.all([backupData(options), backupData(options)]);

  assert.notEqual(results[0].targetDir, results[1].targetDir);
  assert.equal(readdirSync(options.backupRoot).some((name) => name.startsWith('.pending-')), false);
  for (const result of results) {
    assert.deepEqual(readBackupRows(result.targetDir), [1]);
    assert.equal(readFileSync(join(result.targetDir, 'uploads', 'proof.png'), 'utf8'), 'uploaded proof');
  }
});

test('failed online backup exposes the database error and removes the incomplete directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zw-backup-failure-'));
  const databasePath = join(root, 'invalid.sqlite');
  const backupRoot = join(root, 'backups');
  writeFileSync(databasePath, 'invalid database');

  await assert.rejects(backupData({
    databasePath,
    uploadDir: join(root, 'uploads'),
    backupRoot,
    retentionDays: 0
  }), /file is not a database/);

  assert.deepEqual(readdirSync(backupRoot), []);
  assert.equal(readFileSync(databasePath, 'utf8'), 'invalid database');
});

test('retention cleanup leaves pending backup directories available to the running backup', () => {
  const root = mkdtempSync(join(tmpdir(), 'zw-backup-pending-'));
  const pendingDir = join(root, '.pending-running-backup');
  mkdirSync(pendingDir);
  utimesSync(pendingDir, OLD_BACKUP_TIME, OLD_BACKUP_TIME);

  const removed = pruneOldBackups({ backupRoot: root, retentionDays: RETENTION_TEST_DAYS });

  assert.deepEqual(removed, []);
  assert.deepEqual(readdirSync(root), ['.pending-running-backup']);
});

test('docker build excludes local configuration, database files and dependencies', () => {
  const patterns = new Set(readFileSync('.dockerignore', 'utf8').split(/\r?\n/));
  for (const pattern of ['node_modules', '**/node_modules', '.env*', '**/.env*', 'data', 'backups', '*.sqlite*', '**/*.sqlite*']) {
    assert.equal(patterns.has(pattern), true, `missing Docker ignore pattern ${pattern}`);
  }
});
