import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, TEST_USER_EMAIL, loginUser } from './helpers/test-app.js';

test('admin adjustment writes ledger and audit log', async () => {
  const context = createTestApp();
  await loginUser(context);
  const user = context.db.prepare('SELECT id FROM users WHERE email = ?').get(TEST_USER_EMAIL);

  await request(context.app)
    .post(`/api/admin/users/${user.id}/adjust-points`)
    .send({ points: 5, reason: '客服补偿' })
    .expect(200);

  const balance = context.db
    .prepare('SELECT points_balance FROM users WHERE id = ?')
    .get(user.id)
    .points_balance;
  const audit = context.db.prepare('SELECT action FROM audit_logs').all();

  assert.equal(balance, 7);
  assert.deepEqual(audit.map((row) => row.action), ['points_adjusted']);
  context.db.close();
});
