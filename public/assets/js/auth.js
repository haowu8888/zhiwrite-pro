import { apiRequest, onUnauthorized } from './api.js';
import { showError as showErrorToast, toast } from './ui.js';

export function createAuthController({ state, refreshAccount, setStatus, onAccountChange }) {
  const nodes = getAuthNodes();

  function applyUser(user, capabilities = { aiConfigured: true }) {
    state.user = user;
    state.aiConfigured = capabilities.aiConfigured;
    state.rewriteModes = capabilities.rewriteModes || [];
    refreshAccount();
    setStatus(accountStatus(user, capabilities.aiConfigured));
    onAccountChange?.();
  }

  async function loadMe() {
    try {
      const data = await apiRequest('/api/me');
      applyUser(data.user, data);
      return data;
    } catch (err) {
      if (err.code !== 'UNAUTHORIZED') throw err;
      applyUser(null);
      return null;
    }
  }

  function setFormError(message) {
    nodes.error.textContent = message;
    nodes.error.classList.toggle('hidden', !message);
  }

  function open() {
    nodes.password.value = '';
    setFormError('');
    nodes.dialog.showModal();
    nodes.email.focus();
  }

  async function submit(action) {
    const email = nodes.email.value.trim();
    const password = nodes.password.value;
    if (!email || password.length < 8) {
      setFormError('请输入邮箱和至少 8 位的密码。');
      return;
    }
    setFormError('');
    const button = action === 'register' ? nodes.registerBtn : nodes.loginBtn;
    await withButtonLoading(button, async () => {
      const data = await apiRequest(`/api/auth/${action}`, {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      nodes.dialog.close();
      nodes.password.value = '';
      const me = await loadMe();
      if (action === 'register') {
        if (me?.aiConfigured) setStatus(registerMessage(data.user));
        toast(registerMessage(data.user), { tone: 'success' });
      }
    });
  }

  async function logout() {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    applyUser(null);
  }

  const showFormError = (err) => setFormError(err.message);
  nodes.form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit('login').catch(showFormError);
  });
  nodes.registerBtn.addEventListener('click', () => submit('register').catch(showFormError));
  nodes.closeBtn.addEventListener('click', () => nodes.dialog.close());
  nodes.openBtn.addEventListener('click', open);
  nodes.logoutBtn.addEventListener('click', () => logout().catch(showErrorToast));
  onUnauthorized(() => {
    if (!state.user) return;
    applyUser(null);
    setStatus('登录已失效，请重新登录。');
    toast('登录已失效，请重新登录。', { tone: 'error' });
  });

  return { loadMe, open };
}

function accountStatus(user, aiConfigured) {
  if (!user) return '请先登录或注册账号。';
  if (aiConfigured) return `已登录 ${user.email}，可以开始处理文本。`;
  return user.role === 'admin'
    ? 'AI 模型还没有配置，请先到「后台 → AI 模型」里填写并保存。'
    : '服务暂未就绪：管理员还没有配置 AI 模型，请稍后再试。';
}

function registerMessage(user) {
  const adminNote = user.role === 'admin' ? '你是第一个账号，已设为管理员。' : '';
  return `注册成功，${adminNote}已赠送 ${user.pointsBalance} 积分。`;
}

function getAuthNodes() {
  return {
    dialog: document.getElementById('authDialog'),
    form: document.getElementById('authForm'),
    email: document.getElementById('authEmail'),
    password: document.getElementById('authPassword'),
    loginBtn: document.getElementById('loginSubmitBtn'),
    registerBtn: document.getElementById('registerSubmitBtn'),
    closeBtn: document.getElementById('closeAuthBtn'),
    openBtn: document.getElementById('loginBtn'),
    logoutBtn: document.getElementById('logoutBtn'),
    error: document.getElementById('authError')
  };
}

async function withButtonLoading(button, action) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = '请稍候...';
  try {
    await action();
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}
