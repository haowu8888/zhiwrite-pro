import dotenv from 'dotenv';
import { backupData } from '../server/src/ops/backup.js';

dotenv.config();

const result = await backupData({
  databasePath: process.env.DATABASE_PATH || './data/app.sqlite',
  uploadDir: process.env.UPLOAD_DIR || './data/uploads',
  backupRoot: process.env.BACKUP_DIR || './backups',
  retentionDays: Number(process.env.BACKUP_RETENTION_DAYS || 0)
});

console.log(`Backup written to ${result.targetDir}`);
if (result.removed.length > 0) {
  console.log(`Removed old backups: ${result.removed.length}`);
}
