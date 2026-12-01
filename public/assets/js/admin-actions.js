import { apiRequest, formatMoney } from './api.js';
import { orderStatusLabel } from './labels.js';
import { openActionDialog, randomPassword, toast } from './ui.js';

const ADJUST_REASONS = Object.freeze(['线下转账补录', '处理失败补偿', '活动赠送', '误充值扣回']);
const REJECT_REASONS = Object.freeze(['未收到付款', '付款金额与订单不符', '截图无法核实', '付款未备注订单号']);
const PASSWORD_MIN_LENGTH = 8;

const ACTIONS = Object.freeze({
  approve: (state, id) => approveOrder(requireRow(state.rows.orders, id)),
  reject: (state, id) => rejectOrder(requireRow(state.rows.orders, id)),
  adjust: (state, id) => adjustPoints(requireRow(state.rows.users, id)),
  'reset-password': (state, id) => resetPassword(requireRow(state.rows.users, id))
});

/** 打开对应的操作对话框；用户确认并成功提交后返回 true。 */
export function runAdminAction(state, action, id) {
  const handler = ACTIONS[action];
  if (!handler) throw new Error(`未知的后台操作：${action}`);
  return handler(state, id);
}

function requireRow(rows, id) {
  const row = rows.get(String(id));
  if (!row) throw new Error('列表数据已过期，请刷新后重试。');
  return row;
}

function orderDetails(order) {
  const details = [
    { label: '订单号', value: order.orderNo },
    { label: '账户', value: order.email },
    { label: '金额', value: `${formatMoney(order.amountCents)} 元` },
    { label: '到账积分', value: `${order.points} 积分` },
    { label: '状态', value: orderStatusLabel(order.status) }
  ];
  if (order.proofFilePath) {
    details.push({ label: '付款截图', value: '在新窗口查看', href: `/api/admin/recharge-orders/${order.id}/proof` });
  }
  return details;
}

function approveOrder(order) {
  return openActionDialog({
    title: '通过充值订单',
    message: '请先核对收款记录与截图，通过后积分立即到账，不能撤销。',
    details: orderDetails(order),
    submitLabel: `确认通过，到账 ${order.points} 积分`,
    onSubmit: async () => {
      await apiRequest(`/api/admin/recharge-orders/${order.id}/approve`, { method: 'POST' });
      toast(`订单 ${order.orderNo} 已通过，${order.email} 到账 ${order.points} 积分。`, { tone: 'success' });
    }
  });
}

function rejectOrder(order) {
  return openActionDialog({
    title: '拒绝充值订单',
    tone: 'danger',
    details: orderDetails(order),
    fields: [{
      name: 'reason', label: '拒绝原因', type: 'textarea', required: true,
      placeholder: '用户会在充值记录里看到这条原因', suggestions: REJECT_REASONS
    }],
    submitLabel: '确认拒绝',
    onSubmit: async ({ reason }) => {
      await apiRequest(`/api/admin/recharge-orders/${order.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() })
      });
      toast(`订单 ${order.orderNo} 已拒绝。`, { tone: 'success' });
    }
  });
}

function signedPoints({ direction, points }) {
  const amount = Number(points);
  if (!Number.isInteger(amount) || amount <= 0) return null;
  return direction === 'deduct' ? -amount : amount;
}

function adjustPoints(user) {
  return openActionDialog({
    title: '调整积分',
    details: [
      { label: '账户', value: user.email },
      { label: '当前余额', value: `${user.pointsBalance} 积分` }
    ],
    fields: [
      { name: 'direction', label: '调整方式', type: 'choice',
        options: [{ value: 'add', label: '增加积分' }, { value: 'deduct', label: '扣除积分' }] },
      { name: 'points', label: '积分数量', type: 'number', required: true, placeholder: '例如 10' },
      { name: 'reason', label: '调整原因', type: 'textarea', required: true,
        placeholder: '会记入积分流水和审计日志', suggestions: ADJUST_REASONS }
    ],
    preview: (values) => {
      const delta = signedPoints(values);
      if (delta === null) return null;
      const after = user.pointsBalance + delta;
      return after < 0
        ? { text: `余额不足，最多只能扣除 ${user.pointsBalance} 积分。`, invalid: true }
        : { text: `调整后余额：${user.pointsBalance} → ${after} 积分` };
    },
    submitLabel: (values) => {
      const delta = signedPoints(values);
      if (delta === null) return '确认调整';
      return delta > 0 ? `确认增加 ${delta} 积分` : `确认扣除 ${-delta} 积分`;
    },
    onSubmit: async (values) => {
      const points = signedPoints(values);
      const data = await apiRequest(`/api/admin/users/${user.id}/adjust-points`, {
        method: 'POST',
        body: JSON.stringify({ points, reason: values.reason.trim() })
      });
      toast(`${user.email} 的余额已调整为 ${data.pointsBalance} 积分。`, { tone: 'success' });
    }
  });
}

function resetPassword(user) {
  return openActionDialog({
    title: '重置密码',
    tone: 'danger',
    message: `为 ${user.email} 设置新密码。重置后该账号在所有设备上都会退出登录。`,
    fields: [{
      name: 'password', label: '新密码', type: 'text', required: true, minLength: PASSWORD_MIN_LENGTH,
      placeholder: `至少 ${PASSWORD_MIN_LENGTH} 位`, hint: '密码以明文显示，方便你复制后告诉对方。',
      generate: { label: '随机生成', create: randomPassword }
    }],
    submitLabel: '确认重置',
    onSubmit: async ({ password }) => {
      await apiRequest(`/api/admin/users/${user.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password })
      });
      toast(`${user.email} 的密码已重置，请把新密码告诉对方。`, { tone: 'success' });
    }
  });
}
