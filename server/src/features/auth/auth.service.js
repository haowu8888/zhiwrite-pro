import { createHash, randomBytes } from 'node:crypto';
import { runTransaction } from '../../db/transaction.js';
import { badRequest, conflict, notFound, unauthorized } from '../../shared/errors.js';
import { hashPassword, verifyPassword } from './password.js';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_TOKEN_BYTES = 32;
const EMAIL_MAX_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;
const LOGIN_FAILED_MESSAGE = '邮箱或密码错误';

export function createAuthService({ db, pointsService, now = () => new Date() }) {
  function createSession(userId) {
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
    const expiresAt = new Date(now().getTime() + SESSION_TTL_MS).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashToken(token), userId, expiresAt);
    return token;
  }

  function createUserRecord({ email, passwordHash }) {
    return runTransaction(db, () => {
      if (findUserByEmail(db, email)) {
        throw conflict('该邮箱已注册，请直接登录', 'EMAIL_TAKEN');
      }
      // 第一个账号成为唯一管理员；single_admin 唯一索引兜底并发注册。
      const role = findAdmin(db) ? 'user' : 'admin';
      const result = db.prepare(`
        INSERT INTO users (email, role, points_balance, password_hash)
        VALUES (?, ?, 0, ?)
      `).run(email, role, passwordHash);
      const userId = Number(result.lastInsertRowid);
      pointsService.grantWelcomePoints(userId);
      return serializeUser(findUserById(db, userId));
    });
  }

  return {
    createSession,
    createUserRecord,

    async register(input) {
      const email = normalizeEmail(input.email);
      const password = validatePassword(input.password);
      if (findUserByEmail(db, email)) {
        throw conflict('该邮箱已注册，请直接登录', 'EMAIL_TAKEN');
      }
      const user = createUserRecord({ email, passwordHash: await hashPassword(password) });
      return { user, token: createSession(user.id) };
    },

    async login(input) {
      const email = normalizeEmail(input.email);
      const password = String(input.password || '');
      const user = findUserByEmail(db, email);
      if (!user?.password_hash || !(await verifyPassword(password, user.password_hash))) {
        throw unauthorized(LOGIN_FAILED_MESSAGE);
      }
      deleteExpiredSessions(db, now());
      return { user: serializeUser(user), token: createSession(user.id) };
    },

    logout(token) {
      if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    },

    resolveSession(token) {
      if (!token) return null;
      const row = db.prepare(`
        SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?
      `).get(hashToken(token), now().toISOString());
      return row ? serializeUser(row) : null;
    },

    getUser(userId) {
      const user = findUserById(db, userId);
      if (!user) throw notFound('用户不存在');
      return serializeUser(user);
    },

    async resetPassword({ userId, password }) {
      const passwordHash = await hashPassword(validatePassword(password));
      runTransaction(db, () => {
        const result = db.prepare(`
          UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `).run(passwordHash, userId);
        if (Number(result.changes) !== 1) throw notFound('用户不存在');
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      });
    },

    async resetAdminPassword(password) {
      const admin = findAdmin(db);
      if (!admin) throw notFound('还没有管理员，请先在网页上注册第一个账号');
      await this.resetPassword({ userId: admin.id, password });
      return serializeUser(admin);
    }
  };
}

export function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!email || email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) {
    throw badRequest('请输入有效的邮箱地址', 'EMAIL_INVALID');
  }
  return email;
}

function validatePassword(value) {
  const password = String(value || '');
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw badRequest(`密码长度需要在 ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 位之间`, 'PASSWORD_INVALID');
  }
  return password;
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function deleteExpiredSessions(db, current) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(current.toISOString());
}

function findUserByEmail(db, email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
}

function findAdmin(db) {
  return db.prepare("SELECT * FROM users WHERE role = 'admin'").get();
}

function findUserById(db, userId) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
}

function serializeUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    pointsBalance: user.points_balance
  };
}
