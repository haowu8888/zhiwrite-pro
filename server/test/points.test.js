import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from './helpers/test-app.js';
import { createPointsService } from '../src/features/points/points.service.js';

test('points ledger updates balance transactionally', () => {
  const { db } = createTestContext();
  const points = createPointsService({ db });
  const userId = db.prepare(`
    INSERT INTO users (email, role, points_balance)
    VALUES ('u@example.com', 'user', 0)
  `).run().lastInsertRowid;

  points.creditPoints({ userId, points: 10, type: 'recharge', relatedId: 'r1', note: 'test' });
  points.consumePoints({ userId, points: 3, relatedId: 'j1', note: 'process' });

  assert.equal(points.getBalance(userId), 7);
  const ledger = db
    .prepare('SELECT type, points, balance_after FROM point_ledger ORDER BY id')
    .all()
    .map((row) => ({ ...row }));

  assert.deepEqual(
    ledger,
    [
      { type: 'recharge', points: 10, balance_after: 10 },
      { type: 'consume', points: -3, balance_after: 7 }
    ]
  );

  db.close();
});

test('points consumption cannot overdraft balance', () => {
  const { db } = createTestContext();
  const points = createPointsService({ db });
  const userId = db.prepare(`
    INSERT INTO users (email, role, points_balance)
    VALUES ('u@example.com', 'user', 0)
  `).run().lastInsertRowid;

  assert.throws(
    () => points.consumePoints({ userId, points: 1, relatedId: 'j1', note: 'process' }),
    /余额不足/
  );

  db.close();
});
