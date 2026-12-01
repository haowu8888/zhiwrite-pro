import { readCookie, SESSION_COOKIE } from './cookies.js';
import { forbidden, unauthorized } from './errors.js';

export function createSessionAuth(authService) {
  return (req, res, next) => {
    const user = authService.resolveSession(readCookie(req, SESSION_COOKIE));
    if (!user) {
      next(unauthorized('请先登录'));
      return;
    }
    req.user = { ...user, sub: user.id };
    next();
  };
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    next(forbidden('需要管理员权限'));
    return;
  }
  next();
}
