import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, loginUser } from './helpers/test-app.js';

const INITIAL_BALANCE = 2;
const PROCESS_COST = 1;
const ADJUSTMENT_POINTS = 5;
const INPUT_TEXT = '事务一致性原文';
const OUTPUT_TEXT = '事务一致性改写结果';
const RESULT_WRITE_ERROR = 'injected job result failure';

async function createContext(t) {
  const context = createTestApp({
    aiFetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: OUTPUT_TEXT } }] })
    })
  });
  t.after(() => context.db.close());
  await loginUser(context);
  return context;
}

function blockResultWrite(db) {
  db.exec(`
    CREATE TRIGGER fail_job_result
    BEFORE UPDATE OF status ON process_jobs
    WHEN NEW.status = 'succeeded'
    BEGIN
      SELECT RAISE(ABORT, '${RESULT_WRITE_ERROR}');
    END;
  `);
}

function blockAuditWrite(db) {
  db.exec(`
    CREATE TRIGGER fail_audit_write
    BEFORE INSERT ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'injected audit failure');
    END;
  `);
}

function accountSnapshot(db) {
  return {
    user: { ...db.prepare('SELECT * FROM users').get() },
    ledger: db.prepare('SELECT * FROM point_ledger ORDER BY id').all().map((row) => ({ ...row }))
  };
}

function assertFailedProcess(db, initialAccount) {
  assert.deepEqual(accountSnapshot(db), initialAccount);
  const job = db.prepare('SELECT * FROM process_jobs').get();
  assert.equal(job.status, 'failed');
  assert.equal(job.charged_points, 0);
  assert.equal(job.output_text, null);
  assert.equal(job.output_preview, null);
  assert.equal(job.error_message, RESULT_WRITE_ERROR);
  assert.ok(job.completed_at);
}

async function createOrder(context) {
  const response = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' })
    .expect(201);
  return response.body.order;
}

test('process result write failure rolls back charge and ledger, then marks job failed', async (t) => {
  const context = await createContext(t);
  const initialAccount = accountSnapshot(context.db);
  blockResultWrite(context.db);

  const response = await request(context.app)
    .post('/api/process')
    .send({ text: INPUT_TEXT })
    .expect(500);

  assert.equal(response.body.code, 'INTERNAL_ERROR');
  assertFailedProcess(context.db, initialAccount);
});

test('async process result write failure rolls back charge and exposes failed job', async (t) => {
  const context = await createContext(t);
  const initialAccount = accountSnapshot(context.db);
  blockResultWrite(context.db);

  const created = await request(context.app)
    .post('/api/process/jobs')
    .send({ text: INPUT_TEXT })
    .expect(202);
  const response = await request(context.app)
    .get(`/api/process/jobs/${created.body.job.id}`)
    .expect(200);

  assert.equal(response.body.job.status, 'failed');
  assert.equal(response.body.job.errorMessage, RESULT_WRITE_ERROR);
  assertFailedProcess(context.db, initialAccount);
});

test('process success commits charge, ledger and complete job result together', async (t) => {
  const context = await createContext(t);
  const response = await request(context.app)
    .post('/api/process')
    .send({ text: INPUT_TEXT })
    .expect(200);

  const job = context.db.prepare('SELECT * FROM process_jobs').get();
  const user = context.db.prepare('SELECT * FROM users').get();
  const ledger = context.db.prepare("SELECT * FROM point_ledger WHERE type = 'consume'").all();
  assert.equal(response.body.output, OUTPUT_TEXT);
  assert.equal(response.body.balance, INITIAL_BALANCE - PROCESS_COST);
  assert.equal(user.points_balance, INITIAL_BALANCE - PROCESS_COST);
  assert.equal(job.status, 'succeeded');
  assert.equal(job.charged_points, PROCESS_COST);
  assert.equal(job.output_text, OUTPUT_TEXT);
  assert.equal(job.output_preview, OUTPUT_TEXT);
  assert.ok(job.completed_at);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].points, -PROCESS_COST);
  assert.equal(ledger[0].balance_after, user.points_balance);
  assert.equal(ledger[0].related_id, String(job.id));
});

for (const points of [ADJUSTMENT_POINTS, -PROCESS_COST]) {
  test(`audit failure rolls back admin adjustment of ${points} and its ledger`, async (t) => {
    const context = await createContext(t);
    const initialAccount = accountSnapshot(context.db);
    blockAuditWrite(context.db);

    await request(context.app)
      .post(`/api/admin/users/${initialAccount.user.id}/adjust-points`)
      .send({ points, reason: '事务回滚验证' })
      .expect(500);

    assert.deepEqual(accountSnapshot(context.db), initialAccount);
    assert.equal(context.db.prepare('SELECT COUNT(*) AS count FROM audit_logs').get().count, 0);
  });
}

test('admin adjustment commits balance, ledger and audit together', async (t) => {
  const context = await createContext(t);
  const user = context.db.prepare('SELECT * FROM users').get();
  const response = await request(context.app)
    .post(`/api/admin/users/${user.id}/adjust-points`)
    .send({ points: ADJUSTMENT_POINTS, reason: '客服补偿' })
    .expect(200);

  const account = accountSnapshot(context.db);
  const adjustment = account.ledger.filter((row) => row.type === 'adjust');
  const audits = context.db.prepare('SELECT * FROM audit_logs').all();
  assert.equal(response.body.pointsBalance, INITIAL_BALANCE + ADJUSTMENT_POINTS);
  assert.equal(account.user.points_balance, response.body.pointsBalance);
  assert.equal(adjustment.length, 1);
  assert.equal(adjustment[0].points, ADJUSTMENT_POINTS);
  assert.equal(adjustment[0].balance_after, response.body.pointsBalance);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'points_adjusted');
  assert.deepEqual(JSON.parse(audits[0].detail_json), {
    points: ADJUSTMENT_POINTS, reason: '客服补偿', balance: response.body.pointsBalance
  });
});

test('audit failure rolls back rejection status and review fields', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  const initialOrder = context.db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(order.id);
  const initialAccount = accountSnapshot(context.db);
  blockAuditWrite(context.db);

  await request(context.app)
    .post(`/api/admin/recharge-orders/${order.id}/reject`)
    .send({ reason: '付款信息不符' })
    .expect(500);

  const actualOrder = context.db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(order.id);
  assert.deepEqual(actualOrder, initialOrder);
  assert.deepEqual(accountSnapshot(context.db), initialAccount);
  assert.equal(context.db.prepare('SELECT COUNT(*) AS count FROM audit_logs').get().count, 0);
});

test('rejection commits review fields and audit together', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  const initialAccount = accountSnapshot(context.db);
  await request(context.app)
    .post(`/api/admin/recharge-orders/${order.id}/reject`)
    .send({ reason: '付款信息不符' })
    .expect(200);

  const rejected = context.db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(order.id);
  const audits = context.db.prepare('SELECT * FROM audit_logs').all();
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.reject_reason, '付款信息不符');
  assert.equal(rejected.reviewed_by, initialAccount.user.id);
  assert.ok(rejected.reviewed_at);
  assert.deepEqual(accountSnapshot(context.db), initialAccount);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'recharge_rejected');
  assert.equal(audits[0].target_id, String(order.id));
  assert.deepEqual(JSON.parse(audits[0].detail_json), { reason: '付款信息不符' });
});
