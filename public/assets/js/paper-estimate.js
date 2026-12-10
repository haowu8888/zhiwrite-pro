import { escapeHtml } from './api.js';
import { CHARS_PER_POINT } from './paper-render.js';
import { requireNodes } from './settings-form.js';

/** 新建论文表单的「预计消耗」：按目标字数估算，余额不够写完全文时提前提示（创建时服务端同样会校验）。 */
export function createPaperEstimate({ state }) {
  const nodes = requireNodes({ chars: 'paperChars', output: 'paperEstimate' });
  const render = () => {
    const { html, short } = describeEstimate(nodes.chars, state);
    nodes.output.innerHTML = html;
    nodes.output.classList.toggle('is-short', short);
  };
  nodes.chars.addEventListener('input', render);
  render();
  return { render };
}

function describeEstimate(input, { user, pass }) {
  const chars = Number(input.value);
  const min = Number(input.min);
  const max = Number(input.max);
  if (!Number.isInteger(chars) || chars < min || chars > max) {
    return { html: `目标字数填 ${min}–${max} 字后显示预计消耗`, short: false };
  }
  const needed = Math.ceil(chars / CHARS_PER_POINT);
  const points = `预计消耗约 <strong>${needed} 积分</strong>`;
  if (!user) return { html: `${points}，登录后可以开始写`, short: false };
  const balance = escapeHtml(String(user.pointsBalance));
  if (user.pointsBalance < needed) {
    const topUp = pass ? '请先到 Haowu 通行证购买或兑换积分' : '请联系管理员补充积分';
    return { html: `${points}，当前余额 ${balance} 积分，不够写完全文，${topUp}，或调低目标字数`, short: true };
  }
  return { html: `${points}，当前余额 ${balance} 积分`, short: false };
}
