/** 后台设置表单的公共部分：按 id 取元素、忙碌状态、结果提示、状态徽标。 */
export function requireNodes(ids) {
  return Object.fromEntries(Object.entries(ids).map(([key, id]) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`页面缺少必要元素 #${id}`);
    return [key, element];
  }));
}

export function showResult(element, message, ok) {
  element.textContent = message;
  element.classList.toggle('hidden', !message);
  element.classList.toggle('is-ok', ok);
  element.classList.toggle('is-error', !ok);
}

export function renderState(element, configured, labels = { on: '已配置', off: '未配置' }) {
  element.textContent = configured ? labels.on : labels.off;
  element.classList.toggle('is-ready', configured);
  element.classList.toggle('is-missing', !configured);
}

/** 执行期间禁用整组按钮，出错时把错误写到结果区域。 */
export async function runBusy({ buttons, button, result, action }) {
  buttons.forEach((item) => { item.disabled = true; });
  const original = button.textContent;
  button.textContent = '请稍候...';
  try {
    await action();
  } catch (err) {
    showResult(result, err.requestId ? `${err.message}（请求编号 ${err.requestId}）` : err.message, false);
  } finally {
    buttons.forEach((item) => { item.disabled = false; });
    button.textContent = original;
  }
}
