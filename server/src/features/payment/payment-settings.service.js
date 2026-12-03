import { badRequest, serviceUnavailable } from '../../shared/errors.js';
import { createSettingsStore, isHttpUrl, maskApiKey, resolveApiKey } from '../settings/settings-store.js';

const PAYMENT_SETTINGS_KEY = 'payment';
const PID_MAX_LENGTH = 64;
const ALLOWED_CHANNELS = Object.freeze(['wechat', 'alipay']);

export function createPaymentSettingsService({ db, config }) {
  const store = createSettingsStore({ db, key: PAYMENT_SETTINGS_KEY, auditAction: 'payment_settings_updated' });
  const load = () => {
    const saved = store.load();
    return saved?.gatewayUrl && saved?.pid && saved?.key ? saved : null;
  };
  const effectivePublicUrl = (settings) => (settings?.publicUrl || config.appOrigin).replace(/\/+$/, '');

  return {
    getSettings: load,

    requireSettings() {
      const settings = load();
      if (!settings) {
        throw serviceUnavailable('管理员还没有配置在线支付，暂时无法充值，请联系管理员', 'PAYMENT_NOT_CONFIGURED');
      }
      return { ...settings, effectivePublicUrl: effectivePublicUrl(settings) };
    },

    isConfigured() {
      return Boolean(load());
    },

    getClientConfig() {
      const settings = load();
      if (!settings) return { configured: false, channels: [] };
      return { configured: true, channels: [...settings.channels] };
    },

    getPublicSettings() {
      const settings = load();
      const base = effectivePublicUrl(settings);
      if (!settings) {
        return {
          configured: false,
          channels: [...ALLOWED_CHANNELS],
          effectivePublicUrl: base,
          notifyUrl: `${base}/api/payments/epay/notify`,
          returnUrl: `${base}/api/payments/epay/return`
        };
      }
      return {
        configured: true,
        gatewayUrl: settings.gatewayUrl,
        pid: settings.pid,
        keyHint: maskApiKey(settings.key),
        publicUrl: settings.publicUrl || '',
        channels: [...settings.channels],
        effectivePublicUrl: base,
        notifyUrl: `${base}/api/payments/epay/notify`,
        returnUrl: `${base}/api/payments/epay/return`,
        updatedAt: settings.updatedAt
      };
    },

    resolveCandidate(input) {
      return normalizeSettings(input, load());
    },

    save({ input, adminId }) {
      const previous = load();
      const settings = normalizeSettings(input, previous);
      const { key, ...visible } = settings;
      store.save({
        value: settings,
        adminId,
        auditDetail: { ...visible, keyChanged: key !== previous?.key }
      });
      return this.getPublicSettings();
    },

    clear({ adminId }) {
      store.save({ value: {}, adminId, auditDetail: { cleared: true } });
      return this.getPublicSettings();
    },

    sensitiveValues() {
      const key = load()?.key;
      return key ? [key] : [];
    }
  };
}

function normalizeSettings(input, previous) {
  const gatewayUrl = normalizeGatewayUrl(input?.gatewayUrl);
  const pid = normalizePid(input?.pid);
  const key = resolveApiKey(input?.key, previous ? { apiKey: previous.key } : null);
  if (!key) throw badRequest('请填写有效的商户密钥', 'PAYMENT_KEY_INVALID');
  const publicUrl = normalizePublicUrl(input?.publicUrl);
  const channels = normalizeChannels(input?.channels);
  return { gatewayUrl, pid, key, publicUrl, channels };
}

function normalizeGatewayUrl(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!isHttpUrl(value)) {
    throw badRequest('网关地址必须是 http:// 或 https:// 开头的完整地址', 'PAYMENT_GATEWAY_URL_INVALID');
  }
  const url = new URL(value);
  if (url.search || url.hash) {
    throw badRequest('网关地址不能包含查询参数或锚点', 'PAYMENT_GATEWAY_URL_INVALID');
  }
  return value;
}

function normalizePid(raw) {
  const pid = String(raw ?? '').trim();
  if (!pid || pid.length > PID_MAX_LENGTH || /\s/.test(pid)) {
    throw badRequest(`商户 ID 不能为空，且不超过 ${PID_MAX_LENGTH} 个字符`, 'PAYMENT_PID_INVALID');
  }
  return pid;
}

function normalizePublicUrl(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!value) return '';
  if (!isHttpUrl(value)) {
    throw badRequest('回调站点地址必须是 http:// 或 https:// 开头的有效地址', 'PAYMENT_PUBLIC_URL_INVALID');
  }
  const url = new URL(value);
  if (url.pathname !== '/' || url.search || url.hash) {
    throw badRequest('回调站点地址只填写协议和域名（如 https://example.com），不要带路径', 'PAYMENT_PUBLIC_URL_INVALID');
  }
  return url.origin;
}

function normalizeChannels(raw) {
  const source = Array.isArray(raw) ? raw : ALLOWED_CHANNELS;
  const unique = [...new Set(source.map((item) => String(item || '').trim()))];
  const invalid = unique.filter((item) => !ALLOWED_CHANNELS.includes(item));
  if (invalid.length > 0) {
    throw badRequest('包含不支持的支付方式', 'PAYMENT_CHANNEL_INVALID');
  }
  if (unique.length === 0) {
    throw badRequest('至少启用一种支付方式（微信或支付宝）', 'PAYMENT_CHANNEL_EMPTY');
  }
  return unique;
}
