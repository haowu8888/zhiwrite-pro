import { badRequest } from '../../shared/errors.js';
import { createSettingsStore, isHttpUrl } from '../settings/settings-store.js';

const REDEEM_SETTINGS_KEY = 'redeem';
const PURCHASE_URL_MAX_LENGTH = 500;

/** 兑换码购买链接（闲鱼/淘宝/发卡平台），显示在用户的充值窗口里；留空则不显示。 */
export function createRedeemSettingsService({ db }) {
  const store = createSettingsStore({ db, key: REDEEM_SETTINGS_KEY, auditAction: 'redeem_settings_updated' });

  return {
    getSettings() {
      return { purchaseUrl: store.load()?.purchaseUrl || '' };
    },

    save({ input, adminId }) {
      const purchaseUrl = normalizePurchaseUrl(input?.purchaseUrl);
      store.save({ value: { purchaseUrl }, adminId, auditDetail: { purchaseUrl } });
      return this.getSettings();
    }
  };
}

function normalizePurchaseUrl(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.length > PURCHASE_URL_MAX_LENGTH || !isHttpUrl(value)) {
    throw badRequest('购买链接必须是 http:// 或 https:// 开头的完整网址', 'REDEEM_PURCHASE_URL_INVALID');
  }
  return value;
}
