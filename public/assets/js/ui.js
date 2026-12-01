import { escapeHtml } from './api.js';

const TOAST_DURATION_MS = 4000;
const RANDOM_PASSWORD_LENGTH = 12;
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';

// 轻提示放在 popover 顶层，后台等模态弹窗打开时也能显示在最上面。
export function toast(message, { tone = 'info', requestId = '' } = {}) {
  const region = requireElement('toastRegion');
  const item = document.createElement('div');
  item.className = `toast toast-${tone}`;
  item.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  item.textContent = message;
  if (requestId) {
    const meta = document.createElement('small');
    meta.textContent = `请求编号 ${requestId}`;
    item.append(meta);
  }
  region.append(item);
  if (region.matches(':popover-open')) region.hidePopover();
  region.showPopover();
  setTimeout(() => {
    item.remove();
    if (!region.childElementCount && region.matches(':popover-open')) region.hidePopover();
  }, TOAST_DURATION_MS);
}

export function showError(err) {
  // 会话失效由登录模块统一提示，这里不重复弹出。
  if (err.code === 'UNAUTHORIZED') return;
  toast(err.message || '操作失败，请稍后重试', { tone: 'error', requestId: err.requestId });
}

export function randomPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(RANDOM_PASSWORD_LENGTH));
  return [...bytes].map((byte) => PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length]).join('');
}

/**
 * 打开页面内操作对话框。onSubmit 抛错时错误显示在对话框内并保持打开；成功后关闭并返回 true。
 * @param {{ title: string, details?: Array<{label: string, value: string, href?: string}>,
 *   message?: string, fields?: object[], submitLabel: string | ((values) => string),
 *   tone?: 'primary'|'danger', preview?: (values) => {text: string, invalid?: boolean} | null,
 *   onSubmit: (values) => Promise<void> }} options
 */
export function openActionDialog(options) {
  const nodes = getActionNodes();
  renderActionDialog(nodes, options);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      nodes.form.onsubmit = null;
      resolve(result);
    };
    const refresh = () => refreshDerived(nodes, options);
    nodes.fields.oninput = refresh;
    nodes.fields.onchange = refresh;
    nodes.cancel.onclick = () => nodes.dialog.close();
    nodes.dialog.onclose = () => finish(false);
    nodes.form.onsubmit = (event) => {
      event.preventDefault();
      submitAction(nodes, options).then((done) => {
        if (!done) return;
        finish(true);
        nodes.dialog.close();
      });
    };
    refresh();
    nodes.dialog.showModal();
    nodes.fields.querySelector('input:not([type="radio"]), textarea')?.focus();
  });
}

async function submitAction(nodes, options) {
  const values = readValues(nodes.fields);
  const problem = validate(options.fields || [], values) || previewProblem(options, values);
  if (problem) {
    setError(nodes, problem);
    return false;
  }
  setError(nodes, '');
  nodes.submit.disabled = true;
  nodes.cancel.disabled = true;
  try {
    await options.onSubmit(values);
    return true;
  } catch (err) {
    setError(nodes, err.requestId ? `${err.message}（请求编号 ${err.requestId}）` : err.message);
    return false;
  } finally {
    nodes.submit.disabled = false;
    nodes.cancel.disabled = false;
  }
}

function renderActionDialog(nodes, options) {
  nodes.dialog.classList.toggle('is-danger', options.tone === 'danger');
  nodes.title.textContent = options.title;
  nodes.message.textContent = options.message || '';
  nodes.message.classList.toggle('hidden', !options.message);
  nodes.details.innerHTML = (options.details || []).map(renderDetail).join('');
  nodes.details.classList.toggle('hidden', !options.details?.length);
  nodes.fields.innerHTML = (options.fields || []).map(renderField).join('');
  bindFieldHelpers(nodes.fields, options.fields || []);
  setError(nodes, '');
}

function renderDetail({ label, value, href }) {
  const content = href
    ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(value)}</a>`
    : escapeHtml(value);
  return `<div><dt>${escapeHtml(label)}</dt><dd>${content}</dd></div>`;
}

function renderField(field) {
  const id = `action-${field.name}`;
  const label = `<label class="action-label" for="${id}">${escapeHtml(field.label)}</label>`;
  if (field.type === 'choice') return renderChoice(field);
  const common = `id="${id}" name="${field.name}" placeholder="${escapeHtml(field.placeholder || '')}" autocomplete="off"`;
  const control = field.type === 'textarea'
    ? `<textarea ${common} rows="3">${escapeHtml(field.value || '')}</textarea>`
    : `<input ${common} type="${field.type || 'text'}" value="${escapeHtml(field.value || '')}"${field.type === 'number' ? ' inputmode="numeric" min="1" step="1"' : ''}>`;
  const extra = field.generate
    ? `<button type="button" class="ghost-btn" data-generate="${field.name}">${escapeHtml(field.generate.label)}</button>`
    : '';
  const suggestions = (field.suggestions || []).map((text) =>
    `<button type="button" class="chip" data-fill="${field.name}" data-text="${escapeHtml(text)}">${escapeHtml(text)}</button>`).join('');
  return `<div class="action-field">${label}<div class="action-control">${control}${extra}</div>
    ${suggestions ? `<div class="chip-row">${suggestions}</div>` : ''}
    ${field.hint ? `<p class="form-hint">${escapeHtml(field.hint)}</p>` : ''}</div>`;
}

function renderChoice(field) {
  const selected = field.value ?? field.options[0].value;
  const options = field.options.map((option) => `<label class="choice">
      <input type="radio" name="${field.name}" value="${escapeHtml(option.value)}"${option.value === selected ? ' checked' : ''}>
      <span>${escapeHtml(option.label)}</span></label>`).join('');
  return `<div class="action-field"><span class="action-label">${escapeHtml(field.label)}</span>
    <div class="choice-group" role="radiogroup" aria-label="${escapeHtml(field.label)}">${options}</div></div>`;
}

function bindFieldHelpers(container, fields) {
  container.querySelectorAll('[data-fill]').forEach((chip) => {
    chip.onclick = () => {
      const target = container.querySelector(`[name="${chip.dataset.fill}"]`);
      target.value = chip.dataset.text;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    };
  });
  container.querySelectorAll('[data-generate]').forEach((button) => {
    const field = fields.find((item) => item.name === button.dataset.generate);
    button.onclick = () => {
      const target = container.querySelector(`[name="${field.name}"]`);
      target.value = field.generate.create();
      target.dispatchEvent(new Event('input', { bubbles: true }));
    };
  });
}

function readValues(container) {
  return Object.fromEntries(new FormData(container.closest('form')).entries());
}

function validate(fields, values) {
  for (const field of fields) {
    const value = String(values[field.name] ?? '').trim();
    if (field.required && !value) return `请填写${field.label}`;
    if (field.type === 'number' && value && !(Number.isInteger(Number(value)) && Number(value) > 0)) {
      return `${field.label}必须是正整数`;
    }
    if (field.minLength && value.length < field.minLength) return `${field.label}至少 ${field.minLength} 位`;
  }
  return '';
}

function previewProblem(options, values) {
  const preview = options.preview?.(values);
  return preview?.invalid ? preview.text : '';
}

function refreshDerived(nodes, options) {
  const values = readValues(nodes.fields);
  const preview = options.preview?.(values) || null;
  nodes.preview.textContent = preview?.text || '';
  nodes.preview.classList.toggle('hidden', !preview);
  nodes.preview.classList.toggle('is-invalid', Boolean(preview?.invalid));
  nodes.submit.textContent = typeof options.submitLabel === 'function'
    ? options.submitLabel(values)
    : options.submitLabel;
}

function setError(nodes, message) {
  nodes.error.textContent = message;
  nodes.error.classList.toggle('hidden', !message);
}

function getActionNodes() {
  return {
    dialog: requireElement('actionDialog'),
    form: requireElement('actionForm'),
    title: requireElement('actionTitle'),
    message: requireElement('actionMessage'),
    details: requireElement('actionDetails'),
    fields: requireElement('actionFields'),
    preview: requireElement('actionPreview'),
    error: requireElement('actionError'),
    cancel: requireElement('actionCancel'),
    submit: requireElement('actionSubmit')
  };
}

function requireElement(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`页面缺少必要元素 #${id}`);
  return element;
}
