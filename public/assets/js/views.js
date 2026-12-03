const VIEWS = Object.freeze(['rewrite', 'paper']);

/** 顶部「改写 / 写论文」切换；当前页记在地址栏 #hash，刷新后保持。 */
export function createViewSwitcher({ onShow }) {
  const tabs = [...document.querySelectorAll('[role="tab"][data-view]')];
  const panels = Object.fromEntries(VIEWS.map((name) => {
    const panel = document.getElementById(`${name}View`);
    if (!panel) throw new Error(`页面缺少必要元素 #${name}View`);
    return [name, panel];
  }));
  let current = null;

  function show(name) {
    const view = VIEWS.includes(name) ? name : 'rewrite';
    for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
    for (const [key, panel] of Object.entries(panels)) panel.classList.toggle('hidden', key !== view);
    if (location.hash.slice(1) !== view) {
      const base = `${location.pathname}${location.search}`;
      history.replaceState(null, '', view === 'rewrite' ? base : `${base}#${view}`);
    }
    current = view;
    onShow[view]?.();
  }

  tabs.forEach((tab) => tab.addEventListener('click', () => show(tab.dataset.view)));
  return {
    show,
    refresh: () => show(current || location.hash.slice(1)),
    start: () => show(location.hash.slice(1))
  };
}
