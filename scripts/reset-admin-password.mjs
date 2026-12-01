import dotenv from 'dotenv';
import { openDatabase } from '../server/src/db/connection.js';
import { migrate } from '../server/src/db/migrate.js';
import { createAuthService } from '../server/src/features/auth/auth.service.js';
import { createPointsService } from '../server/src/features/points/points.service.js';

dotenv.config();

const password = process.argv[2];
if (!password) {
  console.error('用法: npm run admin:reset-password -- <新密码>');
  process.exit(1);
}

const db = openDatabase(process.env.DATABASE_PATH || './data/app.sqlite');
try {
  migrate(db);
  const authService = createAuthService({ db, pointsService: createPointsService({ db }) });
  const admin = await authService.resetAdminPassword(password);
  console.log(`管理员 ${admin.email} 的密码已重置，原有登录已全部失效。`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  db.close();
}
