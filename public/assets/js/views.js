const VIEWS = Object.freeze(['rewrite', 'paper', 'admin']);

/** 地址栏 #view/sub，如 #admin/users；sub 交给对应页面自己解释。 */
export function readHash() {
  const [view = '', sub = ''] = location.hash.slice(1).split('/');
  return { view, sub };
}

export function replaceHash(hash) {
  const base = `${location.pathname}${location.search}`;
  history.replaceState(null, '', hash ? `${base}#${hash}` : base);
}

/** 顶部「改写 / 写论文 / 后台」切换；当前页记在地址栏 #hash，刷新后保持。 */
export function createViewSwitcher({ onShow, onHide = {}, canShow = () => true }) {
  const tabs = [...document.querySelectorAll('[role="tab"][data-view]')];
  const panels = Object.fromEntries(VIEWS.map((name) => {
    const panel = document.getElementById(`${name}View`);
    if (!panel) throw new Error(`页面缺少必要元素 #${name}View`);
    return [name, panel];
  }));
  let current = null;

  function show(name, sub = '') {
    const requested = VIEWS.includes(name) ? name : 'rewrite';
    // 没权限时（如未登录打开 #admin）先显示改写页但保留地址，登录后 refresh 能回到原页面。
    const allowed = canShow(requested);
    const view = allowed ? requested : 'rewrite';
    for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
    for (const [key, panel] of Object.entries(panels)) panel.classList.toggle('hidden', key !== view);
    if (allowed && readHash().view !== view) replaceHash(view === 'rewrite' ? '' : view);
    if (current && current !== view) onHide[current]?.();
    current = view;
    onShow[view]?.(sub);
  }

  const showFromHash = () => {
    const { view, sub } = readHash();
    show(view, sub);
  };
  tabs.forEach((tab) => tab.addEventListener('click', () => show(tab.dataset.view)));
  return { show, refresh: showFromHash, start: showFromHash };
}
