import crypto from 'node:crypto';
import { badRequest } from '../../shared/errors.js';
import { createSettingsStore } from '../settings/settings-store.js';
import { formatYuan, parseYuanToCents } from '../payment/epay.client.js';

const PACKAGES_SETTINGS_KEY = 'recharge_packages';
export const PACKAGE_LIMITS = Object.freeze({
  maxPackages: 6,
  maxNameLength: 20,
  maxAmountCents: 1_000_000,
  maxPoints: 10000
});
const PACKAGE_ID_PATTERN = /^[a-z0-9_-]{1,40}$/;
const PACKAGE_ID_BYTES = 6;

// 后台没保存过套餐时使用的默认价目。
export const DEFAULT_RECHARGE_PACKAGES = Object.freeze([
  Object.freeze({ id: 'starter', name: '入门包', amountCents: 990, points: 10 }),
  Object.freeze({ id: 'standard', name: '标准包', amountCents: 2990, points: 35 }),
  Object.freeze({ id: 'pro', name: '专业包', amountCents: 5990, points: 80 })
]);

export function createPackageSettingsService({ db }) {
  const store = createSettingsStore({ db, key: PACKAGES_SETTINGS_KEY, auditAction: 'recharge_packages_updated' });
  const list = () => store.load()?.packages || DEFAULT_RECHARGE_PACKAGES;

  return {
    list,
    find: (packageId) => list().find((item) => item.id === packageId),
    isCustomized: () => Boolean(store.load()),

    save({ input, adminId }) {
      const packages = normalizePackages(input?.packages, list());
      store.save({ value: { packages }, adminId, auditDetail: { packages } });
      return list();
    }
  };
}

function normalizePackages(raw, previous) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > PACKAGE_LIMITS.maxPackages) {
    throw badRequest(`套餐数量必须是 1–${PACKAGE_LIMITS.maxPackages} 个`, 'PACKAGES_COUNT_INVALID');
  }
  const usedIds = new Set();
  return raw.map((item, index) => {
    const pkg = normalizePackage(item, index, previous);
    const id = usedIds.has(pkg.id) ? newPackageId() : pkg.id;
    usedIds.add(id);
    return { ...pkg, id };
  });
}

function newPackageId() {
  return `pkg-${crypto.randomBytes(PACKAGE_ID_BYTES).toString('hex')}`;
}

/** 价格或积分变了就换新 id：停留在旧页面的用户下单会失败，而不是按新价格扣款。 */
function normalizePackage(item, index, previous) {
  const label = `第 ${index + 1} 个套餐`;
  const name = String(item?.name ?? '').trim();
  if (!name || name.length > PACKAGE_LIMITS.maxNameLength) {
    throw badRequest(`${label}名称不能为空，且不超过 ${PACKAGE_LIMITS.maxNameLength} 个字`, 'PACKAGE_NAME_INVALID');
  }
  const amountCents = parseYuanToCents(item?.price);
  if (amountCents === null || amountCents < 1 || amountCents > PACKAGE_LIMITS.maxAmountCents) {
    throw badRequest(`${label}价格必须是 0.01–${formatYuan(PACKAGE_LIMITS.maxAmountCents)} 元，最多两位小数`, 'PACKAGE_PRICE_INVALID');
  }
  const points = Number(item?.points);
  if (!Number.isInteger(points) || points < 1 || points > PACKAGE_LIMITS.maxPoints) {
    throw badRequest(`${label}积分必须是 1–${PACKAGE_LIMITS.maxPoints} 的整数`, 'PACKAGE_POINTS_INVALID');
  }
  const same = previous.find((old) => old.id === item?.id);
  const keepId = same && PACKAGE_ID_PATTERN.test(same.id) && same.amountCents === amountCents && same.points === points;
  const id = keepId ? same.id : newPackageId();
  return { id, name, amountCents, points };
}
