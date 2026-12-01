export const RECHARGE_PACKAGES = Object.freeze([
  Object.freeze({ id: 'starter', name: '入门包', amountCents: 990, points: 10 }),
  Object.freeze({ id: 'standard', name: '标准包', amountCents: 2990, points: 35 }),
  Object.freeze({ id: 'pro', name: '专业包', amountCents: 5990, points: 80 })
]);

export function findPackage(packageId) {
  return RECHARGE_PACKAGES.find((item) => item.id === packageId);
}
