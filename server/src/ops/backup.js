import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const PENDING_BACKUP_PREFIX = '.pending-';

export async function backupData({ databasePath, uploadDir, backupRoot, retentionDays }) {
  if (!existsSync(databasePath)) {
    throw new Error(`数据库文件不存在: ${databasePath}`);
  }

  const root = resolve(backupRoot);
  mkdirSync(root, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
  const stagingDir = mkdtempSync(join(root, `${PENDING_BACKUP_PREFIX}${stamp}-`));
  const targetDir = join(root, basename(stagingDir).slice(PENDING_BACKUP_PREFIX.length));
  try {
    await backupDatabase(databasePath, join(stagingDir, basename(databasePath)));
    if (existsSync(uploadDir)) {
      cpSync(uploadDir, join(stagingDir, 'uploads'), { recursive: true });
    }
    renameSync(stagingDir, targetDir);
  } catch (err) {
    try {
      removeBackupDirectory(root, stagingDir);
    } catch (cleanupError) {
      throw new AggregateError([err, cleanupError], '备份失败且无法清理未完成的备份目录');
    }
    throw err;
  }

  const removed = pruneOldBackups({ backupRoot: root, retentionDays });
  return { targetDir, removed };
}

async function backupDatabase(databasePath, targetPath) {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    await backup(db, targetPath);
  } finally {
    db.close();
  }
}

function removeBackupDirectory(backupRoot, targetDir) {
  const relativePath = relative(backupRoot, resolve(targetDir));
  if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`备份目录不在指定根目录内: ${targetDir}`);
  }
  rmSync(targetDir, { recursive: true });
}

export function pruneOldBackups({ backupRoot, retentionDays }) {
  if (!retentionDays || !existsSync(backupRoot)) {
    return [];
  }
  const cutoff = Date.now() - Number(retentionDays) * 24 * 60 * 60 * 1000;
  const removed = [];
  for (const entry of readdirSync(backupRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith(PENDING_BACKUP_PREFIX)) continue;
    const fullPath = join(backupRoot, entry.name);
    if (statSync(fullPath).mtimeMs >= cutoff) continue;
    removeBackupDirectory(resolve(backupRoot), fullPath);
    removed.push(fullPath);
  }
  return removed.sort();
}
