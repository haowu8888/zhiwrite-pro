export function expireRechargeOrders(db) {
  const result = db.prepare(`
    UPDATE recharge_orders
    SET status = 'expired', updated_at = CURRENT_TIMESTAMP
    WHERE status IN ('pending_payment', 'proof_uploaded')
      AND expires_at IS NOT NULL
      AND expires_at < ?
  `).run(new Date().toISOString());

  return result.changes;
}
