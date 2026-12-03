import { runTransaction } from '../../db/transaction.js';

/** app_settings 中一项配置的读写：单进程缓存，保存时同库事务写审计日志。 */
export function createSettingsStore({ db, key, auditAction }) {
  let cache;

  return {
    load() {
      if (cache === undefined) {
        const row = db.prepare('SELECT value_json, updated_at FROM app_settings WHERE key = ?').get(key);
        cache = row ? { ...JSON.parse(row.value_json), updatedAt: row.updated_at } : null;
      }
      return cache;
    },

    save({ value, adminId, auditDetail }) {
      runTransaction(db, () => {
        db.prepare(`
          INSERT INTO app_settings (key, value_json, updated_by, updated_at)
          VALUES (?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json,
            updated_by = excluded.updated_by, updated_at = excluded.updated_at
        `).run(key, JSON.stringify(value), adminId);
        db.prepare(`
          INSERT INTO audit_logs (admin_id, action, target_type, target_id, detail_json)
          VALUES (?, ?, 'settings', ?, ?)
        `).run(adminId, auditAction, key, JSON.stringify(auditDetail));
      });
      cache = undefined;
    }
  };
}

const API_KEY_HINT_CHARS = 4;
const API_KEY_MAX_LENGTH = 500;

export function maskApiKey(apiKey) {
  if (apiKey.length <= API_KEY_HINT_CHARS * 2) return '••••';
  return `${apiKey.slice(0, 3)}…${apiKey.slice(-API_KEY_HINT_CHARS)}`;
}

/** 表单里的 Key 留空时沿用已保存的 Key。 */
export function resolveApiKey(input, previous) {
  const apiKey = String(input || '').trim() || previous?.apiKey || '';
  if (!apiKey || apiKey.length > API_KEY_MAX_LENGTH || /\s/.test(apiKey)) return null;
  return apiKey;
}

export function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}
