import { badRequest } from '../../shared/errors.js';
import { runTransaction } from '../../db/transaction.js';

const WELCOME_POINTS = 2;

export function createPointsService({ db }) {
  const updateBalance = (userId, delta, type, relatedId, note) => runTransaction(db, () => {
    const user = db.prepare('SELECT points_balance FROM users WHERE id = ?').get(userId);
    if (!user) {
      throw badRequest('用户不存在');
    }
    const balanceAfter = user.points_balance + delta;
    if (balanceAfter < 0) {
      throw badRequest('积分余额不足');
    }

    db.prepare(`
      UPDATE users
      SET points_balance = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(balanceAfter, userId);

    db.prepare(`
      INSERT INTO point_ledger (user_id, type, points, balance_after, related_id, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, type, delta, balanceAfter, relatedId || null, note || null);

    return balanceAfter;
  });

  const consumePoints = ({ userId, points, relatedId, note }) => {
    if (!Number.isInteger(points) || points <= 0) {
      throw badRequest('积分必须是正整数');
    }
    return updateBalance(userId, -points, 'consume', relatedId, note);
  };

  return {
    getBalance(userId) {
      const row = db.prepare('SELECT points_balance FROM users WHERE id = ?').get(userId);
      return row?.points_balance ?? 0;
    },

    grantWelcomePoints(userId) {
      return updateBalance(userId, WELCOME_POINTS, 'grant', 'welcome', '新用户赠送');
    },

    consumePoints,

    adjustPoints({ userId, points, relatedId, note }) {
      if (!Number.isInteger(points) || points === 0) {
        throw badRequest('调整积分必须是非零整数');
      }
      return updateBalance(userId, points, 'adjust', relatedId, note);
    },

    // 以下异步接口与通行证版（pass-points.service.js）一致，业务代码只调这几个。
    async refreshBalance(userId) {
      return this.getBalance(userId);
    },

    /** 扣积分和落库在同一事务；points 为 0 时只执行 apply。 */
    async charge({ userId, points, relatedId, note }, apply) {
      return runTransaction(db, () => {
        if (points > 0) consumePoints({ userId, points, relatedId, note });
        return apply();
      });
    },

    /** 调账和 apply（如写审计日志）在同一事务，apply 拿到调整后的余额。 */
    async adjust(input, apply = () => {}) {
      return runTransaction(db, () => {
        const balance = this.adjustPoints(input);
        apply(balance);
        return balance;
      });
    }
  };
}
