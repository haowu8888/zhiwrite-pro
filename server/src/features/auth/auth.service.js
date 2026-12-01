import { badRequest } from '../../shared/errors.js';

const LOCAL_USER = Object.freeze({
  email: 'local@zhiwrite.local',
  role: 'admin'
});

export function createAuthService({ db, pointsService }) {
  return {
    ensureLocalUser() {
      const existing = findLocalUser(db);
      if (existing) {
        return serializeUser(existing);
      }
      return serializeUser(createLocalUser({ db, pointsService }));
    },

    getUser(userId) {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      if (!user) {
        throw badRequest('用户不存在');
      }
      return serializeUser(user);
    }
  };
}

function findLocalUser(db) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(LOCAL_USER.email);
}

function createLocalUser({ db, pointsService }) {
  const result = db.prepare(`
    INSERT INTO users (email, role, points_balance)
    VALUES (?, ?, 0)
  `).run(LOCAL_USER.email, LOCAL_USER.role);

  pointsService.grantWelcomePoints(Number(result.lastInsertRowid));
  return db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
}

function serializeUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    pointsBalance: user.points_balance
  };
}
