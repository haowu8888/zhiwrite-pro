import crypto from 'node:crypto';
import { badRequest } from '../../shared/errors.js';
import { createSettingsStore } from '../settings/settings-store.js';

const MODES_SETTINGS_KEY = 'rewrite_modes';
export const BUILTIN_REWRITE_MODES = Object.freeze(['academic', 'business', 'plain']);
export const REWRITE_MODE_LIMITS = Object.freeze({
  maxModes: 10,
  maxNameLength: 12,
  maxPromptLength: 3000
});
const MODE_ID_PATTERN = /^cm-[a-f0-9]{12}$/;
const MODE_ID_BYTES = 6;

/** 管理员自定义的改写模式：{ id, name, prompt }；提示词只在服务端使用，用户端只拿到 id 和名称。 */
export function createRewriteModesService({ db }) {
  const store = createSettingsStore({ db, key: MODES_SETTINGS_KEY, auditAction: 'rewrite_modes_updated' });
  const list = () => store.load()?.modes || [];

  return {
    list,
    find: (id) => list().find((mode) => mode.id === id),
    publicList: () => list().map(({ id, name }) => ({ id, name })),

    save({ input, adminId }) {
      const modes = normalizeModes(input?.modes, list());
      store.save({ value: { modes }, adminId, auditDetail: { modes: modes.map(({ id, name }) => ({ id, name })) } });
      return list();
    }
  };
}

function normalizeModes(raw, previous) {
  if (!Array.isArray(raw) || raw.length > REWRITE_MODE_LIMITS.maxModes) {
    throw badRequest(`自定义模式最多 ${REWRITE_MODE_LIMITS.maxModes} 个`, 'REWRITE_MODES_COUNT_INVALID');
  }
  const previousIds = new Set(previous.map((mode) => mode.id));
  const usedIds = new Set();
  const usedNames = new Set();
  return raw.map((item, index) => {
    const mode = normalizeMode(item, index);
    if (usedNames.has(mode.name)) {
      throw badRequest(`第 ${index + 1} 个模式的名称和前面的重复了`, 'REWRITE_MODE_NAME_DUPLICATE');
    }
    usedNames.add(mode.name);
    // 只沿用已保存过的 id；新加的或重复的 id 一律重新生成，避免客户端伪造。
    const keepId = previousIds.has(item?.id) && MODE_ID_PATTERN.test(item.id) && !usedIds.has(item.id);
    const id = keepId ? item.id : newModeId();
    usedIds.add(id);
    return { id, ...mode };
  });
}

function normalizeMode(item, index) {
  const label = `第 ${index + 1} 个模式`;
  const name = String(item?.name ?? '').trim();
  if (!name || name.length > REWRITE_MODE_LIMITS.maxNameLength) {
    throw badRequest(`${label}名称不能为空，且不超过 ${REWRITE_MODE_LIMITS.maxNameLength} 个字`, 'REWRITE_MODE_NAME_INVALID');
  }
  const prompt = String(item?.prompt ?? '').trim();
  if (!prompt || prompt.length > REWRITE_MODE_LIMITS.maxPromptLength) {
    throw badRequest(`${label}提示词不能为空，且不超过 ${REWRITE_MODE_LIMITS.maxPromptLength} 个字`, 'REWRITE_MODE_PROMPT_INVALID');
  }
  return { name, prompt };
}

function newModeId() {
  return `cm-${crypto.randomBytes(MODE_ID_BYTES).toString('hex')}`;
}
