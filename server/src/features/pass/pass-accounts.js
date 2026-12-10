import { runTransaction } from '../../db/transaction.js';
import { conflict } from '../../shared/errors.js';

const SQLITE_TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * 本站账号和通行证账号的关联：单点登录回来找（或迁移、新建）本地账号；启动时把老账号批量迁过去。
 * 老账号迁移 = 通行证按原 scrypt 密码哈希建号（用原密码就能登录）+ 本地积分按 idemKey 一次性转入。
 */
export function createPassAccounts({ db, pass, authService }) {
  const findByPassId = (passUserId) => db.prepare('SELECT * FROM users WHERE pass_user_id = ?').get(passUserId);
  const findByEmail = (email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const link = (userId, passUserId, balance) => db.prepare(`
    UPDATE users SET pass_user_id = ?, points_balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).run(passUserId, balance, userId);

  async function migrateUser(row) {
    const result = await pass.importUser({
      email: row.email,
      passwordHash: row.password_hash,
      balance: row.points_balance,
      idemKey: migrateKey(row.id),
      createdAt: toIso(row.created_at)
    });
    link(row.id, result.user.id, result.balance);
    return { passUserId: result.user.id, created: result.created, balance: result.balance };
  }

  // 没有密码的老账号（早期本地版）无法按密码迁移：同邮箱的人在通行证注册后，余额按 grant 转入。
  async function adoptWithoutPassword(row, passUserId) {
    const balance = row.points_balance > 0
      ? (await pass.grant({ userId: passUserId, amount: row.points_balance, idemKey: migrateKey(row.id), note: '从智写无忧迁移余额' })).balance
      : row.points_balance;
    link(row.id, passUserId, balance);
  }

  async function linkOrCreate(passUser) {
    const old = findByEmail(passUser.email);
    if (old?.pass_user_id) throw conflict('这个邮箱已关联另一个通行证账号，请联系管理员', 'PASS_LINK_CONFLICT');
    if (old?.password_hash) {
      const migrated = await migrateUser(old);
      if (migrated.passUserId !== passUser.id) throw conflict('账号关联出错，请联系管理员', 'PASS_LINK_CONFLICT');
      return old.id;
    }
    if (old) {
      await adoptWithoutPassword(old, passUser.id);
      return old.id;
    }
    return runTransaction(db, () => Number(db.prepare(`
      INSERT INTO users (email, role, points_balance, password_hash, pass_user_id) VALUES (?, 'user', 0, NULL, ?)
    `).run(passUser.email, passUser.id).lastInsertRowid));
  }

  return {
    /** 单点登录回来：按通行证用户 ID 找本地账号，没关联过就按邮箱迁移老账号，都没有就新建。 */
    async signIn({ user: passUser, balance }) {
      const userId = findByPassId(passUser.id)?.id ?? await linkOrCreate(passUser);
      if (Number.isInteger(balance)) {
        db.prepare('UPDATE users SET points_balance = ? WHERE id = ?').run(balance, userId);
      }
      return { user: authService.getUser(userId), token: authService.createSession(userId) };
    },

    /** 把还没关联、有密码的老账号迁到通行证；失败的下次启动或用户登录时再迁。 */
    async migrateAll() {
      const rows = db.prepare('SELECT * FROM users WHERE pass_user_id IS NULL AND password_hash IS NOT NULL ORDER BY id').all();
      const results = [];
      for (const row of rows) {
        try {
          results.push({ email: row.email, ok: true, ...(await migrateUser(row)) });
        } catch (err) {
          results.push({ email: row.email, ok: false, error: err.message });
        }
      }
      return results;
    }
  };
}

const migrateKey = (userId) => `migrate:zhiwrite:${userId}`;

// SQLite CURRENT_TIMESTAMP 是不带时区的 UTC 时间
function toIso(value) {
  return SQLITE_TIMESTAMP.test(value) ? `${value.replace(' ', 'T')}Z` : value;
}
