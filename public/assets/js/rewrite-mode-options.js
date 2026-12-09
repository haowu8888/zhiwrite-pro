/** 内置模式写在页面里，管理员自定义的模式放进一个 optgroup；当前选中的模式被删掉时回到第一个内置模式。 */
export function renderCustomModeOptions(select, modes) {
  const selected = select.value;
  select.querySelector('optgroup[data-custom-modes]')?.remove();
  if (modes.length) {
    const group = document.createElement('optgroup');
    group.label = '自定义';
    group.dataset.customModes = '';
    group.append(...modes.map(({ id, name }) => new Option(name, id)));
    select.append(group);
  }
  select.value = selected;
  if (select.value !== selected) select.selectedIndex = 0;
}
