const JOB_STATUS = Object.freeze({
  processing: '处理中',
  succeeded: '成功',
  failed: '失败',
  partial: '部分完成'
});

const ORDER_STATUS = Object.freeze({
  pending_payment: '待支付',
  proof_uploaded: '待审核',
  expired: '已过期',
  approved: '已通过',
  rejected: '已拒绝'
});

const LEDGER_TYPE = Object.freeze({
  grant: '赠送',
  recharge: '充值',
  consume: '消费',
  refund: '退款',
  adjust: '调账'
});

const ROLE = Object.freeze({
  user: '用户',
  admin: '管理员'
});

const AUDIT_ACTION = Object.freeze({
  recharge_approved: '充值通过',
  recharge_rejected: '充值拒绝',
  points_adjusted: '积分调账',
  password_reset: '重置密码'
});

function labelFrom(labels) {
  return (value) => labels[value] || String(value ?? '');
}

export const jobStatusLabel = labelFrom(JOB_STATUS);
export const orderStatusLabel = labelFrom(ORDER_STATUS);
export const ledgerTypeLabel = labelFrom(LEDGER_TYPE);
export const roleLabel = labelFrom(ROLE);
export const auditActionLabel = labelFrom(AUDIT_ACTION);
