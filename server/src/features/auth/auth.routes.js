import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { clearSessionCookie, readCookie, SESSION_COOKIE, setSessionCookie } from '../../shared/cookies.js';
import { SESSION_TTL_MS } from './auth.service.js';
import { createRateLimiter } from './rate-limiter.js';

const MINUTE_MS = 60 * 1000;
const LOGIN_LIMIT = Object.freeze({ perAccount: 10, perIp: 30, windowMs: 15 * MINUTE_MS });
const REGISTER_LIMIT = Object.freeze({ perIp: 5, windowMs: 60 * MINUTE_MS });

export function createAuthRoutes({ authService, config, now }) {
  const router = Router();
  const secure = new URL(config.appOrigin).protocol === 'https:';
  const accountLimiter = createRateLimiter({
    limit: LOGIN_LIMIT.perAccount, windowMs: LOGIN_LIMIT.windowMs, now,
    message: '该账号登录失败次数过多，请 15 分钟后再试'
  });
  const loginIpLimiter = createRateLimiter({
    limit: LOGIN_LIMIT.perIp, windowMs: LOGIN_LIMIT.windowMs, now,
    message: '登录尝试过于频繁，请 15 分钟后再试'
  });
  const registerLimiter = createRateLimiter({
    limit: REGISTER_LIMIT.perIp, windowMs: REGISTER_LIMIT.windowMs, now,
    message: '注册过于频繁，请稍后再试'
  });

  router.post('/register', asyncHandler(async (req, res) => {
    registerLimiter.hit(req.ip);
    const { user, token } = await authService.register(req.body);
    setSessionCookie(res, { token, maxAgeMs: SESSION_TTL_MS, secure });
    res.status(201).json({ user });
  }));

  router.post('/login', asyncHandler(async (req, res) => {
    const accountKey = `${req.ip}|${String(req.body.email || '').trim().toLowerCase()}`;
    loginIpLimiter.hit(req.ip);
    accountLimiter.hit(accountKey);
    const { user, token } = await authService.login(req.body);
    accountLimiter.reset(accountKey);
    setSessionCookie(res, { token, maxAgeMs: SESSION_TTL_MS, secure });
    res.json({ user });
  }));

  router.post('/logout', (req, res) => {
    authService.logout(readCookie(req, SESSION_COOKIE));
    clearSessionCookie(res, { secure });
    res.status(204).end();
  });

  return router;
}
