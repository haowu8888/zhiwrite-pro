const JOB_STATUS = Object.freeze({
  processing: '处理中',
  succeeded: '成功',
  failed: '失败',
  partial: '部分完成'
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

// 已下线功能（人工充值审核、在线支付、兑换码）的动作名保留，旧审计日志仍按中文显示。
const AUDIT_ACTION = Object.freeze({
  recharge_approved: '充值通过',
  recharge_rejected: '充值拒绝',
  points_adjusted: '积分调账',
  password_reset: '重置密码',
  ai_settings_updated: '修改 AI 模型',
  scholar_settings_updated: '修改文献检索',
  payment_settings_updated: '修改在线支付',
  redeem_settings_updated: '修改兑换码购买链接',
  redeem_codes_generated: '生成兑换码',
  redeem_code_disabled: '作废兑换码',
  rewrite_modes_updated: '修改改写模式'
});

const PAPER_STATUS = Object.freeze({
  outlining: '生成大纲中',
  outline_ready: '待确认大纲',
  writing: '写作中',
  paused: '已暂停',
  completed: '已完成',
  failed: '大纲生成失败'
});

const PAPER_TYPE = Object.freeze({
  course: '课程论文',
  thesis: '本科毕业论文',
  journal: '期刊论文',
  review: '文献综述'
});

const ANALYTICS_EVENT = Object.freeze({
  pageview: '页面访问',
  tool_to_rewrite: '自查带入改写'
});

function labelFrom(labels) {
  return (value) => labels[value] || String(value ?? '');
}

export const jobStatusLabel = labelFrom(JOB_STATUS);
export const ledgerTypeLabel = labelFrom(LEDGER_TYPE);
export const roleLabel = labelFrom(ROLE);
export const auditActionLabel = labelFrom(AUDIT_ACTION);
export const paperStatusLabel = labelFrom(PAPER_STATUS);
export const paperTypeLabel = labelFrom(PAPER_TYPE);
export const analyticsEventLabel = labelFrom(ANALYTICS_EVENT);
