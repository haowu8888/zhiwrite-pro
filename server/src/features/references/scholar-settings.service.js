import { badRequest } from '../../shared/errors.js';
import { createSettingsStore, maskApiKey, resolveApiKey } from '../settings/settings-store.js';

/** OpenAlex API Key 可选：不填时按 OpenAlex 的免 Key 模式检索，额度很小。 */
export function createScholarSettingsService({ db }) {
  const store = createSettingsStore({ db, key: 'scholar', auditAction: 'scholar_settings_updated' });
  const savedKey = () => store.load()?.apiKey || '';

  return {
    apiKey: savedKey,

    getPublicSettings() {
      const settings = store.load();
      if (!settings?.apiKey) return { hasKey: false };
      return { hasKey: true, apiKeyHint: maskApiKey(settings.apiKey), updatedAt: settings.updatedAt };
    },

    resolveCandidateKey: (input) => String(input?.apiKey || '').trim() || savedKey(),

    save({ input, adminId }) {
      const apiKey = resolveApiKey(input.apiKey, null);
      if (!apiKey) throw badRequest('请填写有效的 OpenAlex API Key', 'SCHOLAR_API_KEY_INVALID');
      store.save({ value: { apiKey }, adminId, auditDetail: { apiKeyChanged: apiKey !== savedKey() } });
      return this.getPublicSettings();
    },

    clear({ adminId }) {
      store.save({ value: {}, adminId, auditDetail: { apiKeyRemoved: true } });
      return this.getPublicSettings();
    },

    sensitiveValues() {
      const apiKey = savedKey();
      return apiKey ? [apiKey] : [];
    }
  };
}
