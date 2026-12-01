import { apiRequest } from './api.js';

export function createAuthController({ state, refreshAccount, setStatus }) {
  async function loadMe() {
    const data = await apiRequest('/api/me');
    state.user = data.user;
    refreshAccount();
    setStatus('本地账户已就绪，可以开始处理文本。');
    return data.user;
  }

  function open() {
    setStatus('当前为本地账户模式，无需邮箱登录。');
  }

  return { loadMe, open };
}
