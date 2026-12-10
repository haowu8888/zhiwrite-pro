import { requireNodes } from './settings-form.js';
import { showError } from './ui.js';

/**
 * 顶部「充值」：接入 Haowu 通行证时在新标签页打开通行证的购买积分页（那里也能兑换卡密），
 * 用户点过之后回到本页时刷新一次余额。本站账号模式没有充值入口，按钮由 points.renderAccount 隐藏。
 */
export function createPassShopController({ state, auth, points }) {
  const { button } = requireNodes({ button: 'rechargeBtn' });
  let awaitingReturn = false;

  button.addEventListener('click', () => {
    if (!state.user) {
      auth.open().catch(showError);
      return;
    }
    if (!state.pass) {
      showError(new Error('本站没有接入 Haowu 通行证，不提供充值。'));
      return;
    }
    window.open(state.pass.shopUrl, '_blank', 'noopener');
    awaitingReturn = true;
  });

  window.addEventListener('focus', () => {
    if (!awaitingReturn) return;
    awaitingReturn = false;
    points.refreshBalance().catch(showError);
  });
}
