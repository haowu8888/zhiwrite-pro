import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { readCookie, setSessionCookie } from '../../shared/cookies.js';
import { SESSION_TTL_MS } from '../auth/auth.service.js';

const STATE_COOKIE = 'zw_oauth';
const STATE_TTL_MS = 10 * 60 * 1000;
const STATE_BYTES = 18;
const ERROR_MAX_LENGTH = 120;

/** /auth/login 跳到 Haowu 通行证登录；/auth/callback 是通行证带授权码跳回来，换用户、建本站会话。 */
export function createPassRoutes({ pass, passAccounts, config }) {
  const router = Router();
  const secure = new URL(config.appOrigin).protocol === 'https:';
  const redirectUri = `${config.appOrigin}/auth/callback`;
  const stateCookie = { httpOnly: true, sameSite: 'lax', secure, path: '/auth' };

  router.get('/login', (req, res) => {
    const state = randomBytes(STATE_BYTES).toString('base64url');
    const back = Buffer.from(safeReturn(req.query.return)).toString('base64url');
    res.cookie(STATE_COOKIE, `${state}.${back}`, { ...stateCookie, maxAge: STATE_TTL_MS });
    res.set('Cache-Control', 'no-store').redirect(302, pass.authorizeUrl(redirectUri, state));
  });

  router.get('/callback', asyncHandler(async (req, res) => {
    const [state, encodedBack = ''] = readCookie(req, STATE_COOKIE).split('.');
    const back = safeReturn(Buffer.from(encodedBack, 'base64url').toString());
    res.clearCookie(STATE_COOKIE, stateCookie).set('Cache-Control', 'no-store');
    const code = String(req.query.code || '');
    if (!state || !code || !sameString(state, String(req.query.state || ''))) {
      res.redirect(302, withError(back, '登录已过期，请重新登录'));
      return;
    }
    try {
      const { token } = await passAccounts.signIn(await pass.exchange(code, redirectUri));
      setSessionCookie(res, { token, maxAgeMs: SESSION_TTL_MS, secure });
      res.redirect(302, back);
    } catch (err) {
      res.redirect(302, withError(back, err.message));
    }
  }));

  return router;
}

// 只跳回本站路径，防止被当成开放跳转
function safeReturn(value) {
  const path = String(value || '/');
  return path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/\\') ? path : '/';
}

function withError(back, message) {
  const url = new URL(back, 'http://local');
  url.searchParams.set('loginError', String(message).slice(0, ERROR_MAX_LENGTH));
  return url.pathname + url.search + url.hash;
}

function sameString(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
