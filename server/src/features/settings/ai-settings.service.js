import { badRequest, serviceUnavailable } from '../../shared/errors.js';
import { createSettingsStore, isHttpUrl, maskApiKey, resolveApiKey } from './settings-store.js';

const AI_SETTINGS_KEY = 'ai';
const TIMEOUT_SECONDS = Object.freeze({ min: 1, max: 300 });
const MS_PER_SECOND = 1000;
const MODEL_MAX_LENGTH = 100;

export function createAiSettingsService({ db }) {
  const store = createSettingsStore({ db, key: AI_SETTINGS_KEY, auditAction: 'ai_settings_updated' });
  const load = () => store.load();

  return {
    /** 处理任务用：未配置时直接报错，不使用任何默认值。 */
    requireSettings() {
      const settings = load();
      if (!settings) {
        throw serviceUnavailable('管理员还没有配置 AI 模型，暂时无法处理，请联系管理员', 'AI_NOT_CONFIGURED');
      }
      return settings;
    },

    isConfigured() {
      return Boolean(load());
    },

    /** 给浏览器看的版本：API Key 只返回尾号。 */
    getPublicSettings() {
      const settings = load();
      if (!settings) return { configured: false };
      return {
        configured: true,
        baseUrl: settings.baseUrl,
        model: settings.model,
        timeoutSeconds: settings.timeoutMs / MS_PER_SECOND,
        apiKeyHint: maskApiKey(settings.apiKey),
        updatedAt: settings.updatedAt
      };
    },

    /** 校验表单值；API Key 留空时沿用已保存的 Key。 */
    resolveCandidate(input) {
      return normalizeSettings(input, load());
    },

    /** 只校验连接所需的接口地址和 Key，用于获取模型列表。 */
    resolveConnection(input) {
      return normalizeConnection(input, load());
    },

    save({ input, adminId }) {
      const previous = load();
      const settings = normalizeSettings(input, previous);
      const { apiKey, ...visible } = settings;
      store.save({
        value: settings,
        adminId,
        auditDetail: { ...visible, apiKeyChanged: apiKey !== previous?.apiKey }
      });
      return this.getPublicSettings();
    },

    sensitiveValues() {
      const apiKey = load()?.apiKey;
      return apiKey ? [apiKey] : [];
    }
  };
}

function normalizeConnection(input, previous) {
  const baseUrl = String(input.baseUrl || '').trim();
  if (!isHttpUrl(baseUrl)) {
    throw badRequest('接口地址必须是 http:// 或 https:// 开头的完整地址，且不能包含账号密码', 'AI_BASE_URL_INVALID');
  }
  const apiKey = resolveApiKey(input.apiKey, previous);
  if (!apiKey) throw badRequest('请填写有效的 API Key', 'AI_API_KEY_INVALID');
  return { baseUrl, apiKey };
}

function normalizeSettings(input, previous) {
  const { baseUrl, apiKey } = normalizeConnection(input, previous);
  const model = String(input.model || '').trim();
  const timeoutSeconds = Number(input.timeoutSeconds);
  if (!model || model.length > MODEL_MAX_LENGTH) {
    throw badRequest(`模型名称不能为空，且不超过 ${MODEL_MAX_LENGTH} 个字符`, 'AI_MODEL_INVALID');
  }
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < TIMEOUT_SECONDS.min || timeoutSeconds > TIMEOUT_SECONDS.max) {
    throw badRequest(`超时时间必须是 ${TIMEOUT_SECONDS.min}-${TIMEOUT_SECONDS.max} 之间的整数秒`, 'AI_TIMEOUT_INVALID');
  }
  return { baseUrl, model, apiKey, timeoutMs: timeoutSeconds * MS_PER_SECOND };
}
