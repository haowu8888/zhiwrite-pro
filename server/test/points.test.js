import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from './helpers/test-app.js';
import { createPointsService } from '../src/features/points/points.service.js';
import { topUpHint } from '../src/features/points/top-up-hint.js';

test('points ledger updates balance transactionally', () => {
  const { db } = createTestContext();
  const points = createPointsService({ db });
  const userId = db.prepare(`
    INSERT INTO users (email, role, points_balance)
    VALUES ('u@example.com', 'user', 0)
  `).run().lastInsertRowid;

  points.adjustPoints({ userId, points: 10, relatedId: 'admin:1', note: 'test' });
  points.consumePoints({ userId, points: 3, relatedId: 'j1', note: 'process' });

  assert.equal(points.getBalance(userId), 7);
  const ledger = db
    .prepare('SELECT type, points, balance_after FROM point_ledger ORDER BY id')
    .all()
    .map((row) => ({ ...row }));

  assert.deepEqual(
    ledger,
    [
      { type: 'adjust', points: 10, balance_after: 10 },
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

test('top-up hint points to Haowu Pass when integrated and to the admin otherwise', () => {
  assert.equal(topUpHint({ url: 'https://pass.example.test' }), '到 Haowu 通行证购买或兑换积分');
  assert.equal(topUpHint(null), '联系管理员补充积分');
});
