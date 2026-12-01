import { forbidden } from './errors.js';

export function createLocalAuth(authService) {
  return (req, res, next) => {
    const user = authService.ensureLocalUser();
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
