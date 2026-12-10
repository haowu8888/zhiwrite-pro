import { randomBytes } from 'node:crypto';
import { runTransaction } from '../../db/transaction.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import { consoleLogger } from '../../shared/logger.js';

const IDEM_KEY_BYTES = 12;
const INSUFFICIENT = 'INSUFFICIENT_POINTS';

/**
 * 接入通行证后的积分：余额以通行证为准，users.points_balance 只是缓存，point_ledger 继续记本站流水供后台统计。
 * 对外接口与 points.service.js 的异步部分一致：getBalance / refreshBalance / charge / credit / adjust。
 */
export function createPassPointsService({ db, pass, logger = consoleLogger }) {
  const setCache = (userId, balance) => {
    db.prepare('UPDATE users SET points_balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(balance, userId);
  };

  // 通行证改完余额后，把新余额和这笔流水记到本地
  const mirror = ({ userId, delta, type, relatedId, note, balance }) => {
    setCache(userId, balance);
    db.prepare(`
      INSERT INTO point_ledger (user_id, type, points, balance_after, related_id, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, type, delta, balance, relatedId || null, note || null);
  };

  const passUserIdOf = (userId) => {
    const row = db.prepare('SELECT pass_user_id FROM users WHERE id = ?').get(userId);
    if (!row) throw notFound('用户不存在');
    if (!row.pass_user_id) throw conflict('这个账号还没关联通行证，请让用户先用通行证登录一次', 'PASS_NOT_LINKED');
    return row.pass_user_id;
  };

  const newIdemKey = (prefix) => `zw:${prefix}:${randomBytes(IDEM_KEY_BYTES).toString('base64url')}`;

  // 扣费结果不确定（超时、本地落库失败）时按 idemKey 退回；没扣成通行证会回 404，忽略即可。
  async function refundQuietly({ userId, passUserId, idemKey, note }) {
    try {
      const result = await pass.refund({ userId: passUserId, idemKey, note: `退回：${note}` });
      setCache(userId, result.balance);
    } catch (err) {
      if (err.code === 'CONSUME_NOT_FOUND') return;
      logger.error?.({ event: 'pass_refund_failed', userId, idemKey, message: err.message });
    }
  }

  async function consume({ userId, passUserId, points, note, idemKey }) {
    try {
      return await pass.consume({ userId: passUserId, amount: points, idemKey, note });
    } catch (err) {
      if (err.code === INSUFFICIENT) {
        setCache(userId, err.remote?.balance ?? 0);
        throw badRequest('积分余额不足');
      }
      if (err.code === 'PASS_UNAVAILABLE' || err.status >= 500) await refundQuietly({ userId, passUserId, idemKey, note });
      throw err;
    }
  }

  function change({ userId, passUserId, points, note }) {
    const idemKey = newIdemKey('adjust');
    return points > 0
      ? pass.grant({ userId: passUserId, amount: points, idemKey, note })
      : consume({ userId, passUserId, points: -points, note, idemKey });
  }

  async function revertQuietly({ userId, passUserId, points, note }) {
    try {
      const result = await change({ userId, passUserId, points: -points, note: `撤销：${note}` });
      setCache(userId, result.balance);
    } catch (err) {
      logger.error?.({ event: 'pass_adjust_revert_failed', userId, points, message: err.message });
    }
  }

  const syncOnly = () => {
    throw new Error('接入通行证后积分变动必须走异步接口 charge / credit / adjust');
  };

  return {
    getBalance(userId) {
      return db.prepare('SELECT points_balance FROM users WHERE id = ?').get(userId)?.points_balance ?? 0;
    },
    grantWelcomePoints: syncOnly,
    creditPoints: syncOnly,
    consumePoints: syncOnly,
    adjustPoints: syncOnly,

    /** 用户可能刚在通行证充过值：读通行证余额并更新缓存。 */
    async refreshBalance(userId) {
      const { balance } = await pass.getUser(passUserIdOf(userId));
      setCache(userId, balance);
      return balance;
    },

    /** 先在通行证扣费，再在本地事务里记流水并执行 apply；本地失败就退回通行证。 */
    async charge({ userId, points, relatedId, note }, apply) {
      if (points <= 0) return runTransaction(db, apply);
      const passUserId = passUserIdOf(userId);
      const idemKey = newIdemKey('consume');
      const { balance } = await consume({ userId, passUserId, points, note, idemKey });
      try {
        return runTransaction(db, () => {
          mirror({ userId, delta: -points, type: 'consume', relatedId, note, balance });
          return apply();
        });
      } catch (err) {
        await refundQuietly({ userId, passUserId, idemKey, note });
        throw err;
      }
    },

    /** claim 先占住来源（如兑换码），通行证入账失败再 release；idemKey 保证同一来源只入账一次。 */
    async credit({ userId, points, type, relatedId, note, idemKey, claim = () => {}, release = () => {} }) {
      const passUserId = passUserIdOf(userId);
      runTransaction(db, claim);
      let result;
      try {
        result = await pass.grant({ userId: passUserId, amount: points, idemKey, note });
      } catch (err) {
        runTransaction(db, release);
        throw err;
      }
      if (result.duplicate) setCache(userId, result.balance);
      else mirror({ userId, delta: points, type, relatedId, note, balance: result.balance });
      return result.balance;
    },

    /** 调账后在本地事务里记流水并执行 apply（如写审计日志）；本地失败就在通行证反向调回。 */
    async adjust({ userId, points, relatedId, note }, apply = () => {}) {
      if (!Number.isInteger(points) || points === 0) throw badRequest('调整积分必须是非零整数');
      const passUserId = passUserIdOf(userId);
      const { balance } = await change({ userId, passUserId, points, note });
      try {
        runTransaction(db, () => {
          mirror({ userId, delta: points, type: 'adjust', relatedId, note, balance });
          apply(balance);
        });
      } catch (err) {
        await revertQuietly({ userId, passUserId, points, note });
        throw err;
      }
      return balance;
    }
  };
}
