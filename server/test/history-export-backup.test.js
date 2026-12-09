import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { mkdirSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { createTestApp, TEST_USER_EMAIL, loginUser } from './helpers/test-app.js';
import { pruneOldBackups } from '../src/ops/backup.js';

test('successful processing is visible in user history', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '改写结果内容' } }] })
    })
  });
  await loginUser(context);

  await request(context.app)
    .post('/api/process')
    .send({ text: '原文内容' })
    .expect(200);

  const history = await request(context.app)
    .get('/api/process/history')
    .expect(200);

  assert.equal(history.body.items.length, 1);
  assert.equal(history.body.items[0].status, 'succeeded');
  assert.equal(history.body.items[0].outputPreview, '改写结果内容');
  assert.equal(history.body.items[0].chargedPoints, 1);
  context.db.close();
});

test('history can be filtered and retried from saved input', async () => {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '历史改写结果' } }] })
    })
  });
  await loginUser(context);

  await request(context.app)
    .post('/api/process')
    .send({ text: '合同关键词原文' })
    .expect(200);

  const filtered = await request(context.app)
    .get('/api/process/history?status=succeeded&keyword=合同')
    .expect(200);

  assert.equal(filtered.body.items.length, 1);
  assert.equal(filtered.body.items[0].output, '历史改写结果');

  const retried = await request(context.app)
    .post(`/api/process/history/${filtered.body.items[0].id}/retry`)
    .expect(202);

  assert.equal(retried.body.job.status, 'processing');
  await context.app.locals.waitForJobs();
  context.db.close();
});

test('admin can export recharge orders as csv', async () => {
  const context = createTestApp();
  await loginUser(context);

  await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);

  const response = await request(context.app)
    .get('/api/admin/exports/recharge-orders.csv')
    .expect(200);

  assert.match(response.headers['content-type'], /text\/csv/);
  assert.match(response.text, /orderNo,email,packageName/);
  assert.match(response.text, new RegExp(TEST_USER_EMAIL));
  context.db.close();
});

test('csv exports show times in the configured time zone', async () => {
  const context = createTestApp();
  await loginUser(context);
  // CURRENT_TIMESTAMP 是 UTC，上海时区 +8 小时；ISO 字符串同样换算。
  context.db.prepare("UPDATE users SET created_at = '2026-12-09 06:30:00'").run();
  context.db.prepare("UPDATE point_ledger SET created_at = '2026-12-09T17:05:09.000Z'").run();

  const users = await request(context.app).get('/api/admin/exports/users.csv').expect(200);
  assert.match(users.text, /,2026-12-09 14:30:00$/m);
  assert.doesNotMatch(users.text, /06:30:00/);
  const ledger = await request(context.app).get('/api/admin/exports/point-ledger.csv').expect(200);
  assert.match(ledger.text, /,2026-12-10 01:05:09$/m);
  context.db.close();
});

test('backup pruning removes directories older than retention days', () => {
  const root = mkdtempSync(join(tmpdir(), 'zw-backup-'));
  const oldDir = join(root, 'old');
  const freshDir = join(root, 'fresh');
  mkdirSync(oldDir, { recursive: true });
  mkdirSync(freshDir, { recursive: true });
  writeFileSync(join(oldDir, 'app.sqlite'), '');
  writeFileSync(join(freshDir, 'app.sqlite'), '');

  const oldTime = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
  const freshTime = new Date();
  utimesSync(oldDir, oldTime, oldTime);
  utimesSync(freshDir, freshTime, freshTime);

  const removed = pruneOldBackups({ backupRoot: root, retentionDays: 30 });

  assert.deepEqual(removed, [oldDir]);
  assert.equal(existsSync(oldDir), false);
  assert.equal(existsSync(freshDir), true);
});
