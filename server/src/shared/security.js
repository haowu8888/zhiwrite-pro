import { forbidden } from './errors.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const HOST_AUTHORITY_PATTERN = /^(?:[a-z\d.-]+|\[[a-f\d:.]+\])(?::\d+)?$/i;

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data:",
    "script-src 'self'",
    // 允许内联样式：浏览器用户脚本（如油猴）会向页面注入 <style>，被拦截后其控件会失去样式。
    // 脚本仍只允许同源，页面输出全部转义，内联样式不引入脚本执行风险。
    "style-src 'self' 'unsafe-inline'"
  ].join('; '));
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

export function corsGuard(config) {
  const appOrigin = new URL(config.appOrigin);
  return (req, res, next) => {
    if (!isAllowedHost(req.headers.host, appOrigin)) {
      next(forbidden('请求主机不允许，请使用本机地址访问', 'HOST_FORBIDDEN'));
      return;
    }
    const origin = req.headers.origin;
    if (!origin || req.path.startsWith('/api/payments/')) {
      next();
      return;
    }
    if (!isAllowedOrigin(origin, appOrigin)) {
      next(forbidden('请求来源不允许', 'ORIGIN_FORBIDDEN'));
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    next();
  };
}

function isAllowedHost(host, appOrigin) {
  if (typeof host !== 'string' || !HOST_AUTHORITY_PATTERN.test(host)) return false;
  try {
    const url = new URL(`http://${host}`);
    return url.hostname === appOrigin.hostname || LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function isAllowedOrigin(origin, appOrigin) {
  if (origin === appOrigin.origin) return true;
  try {
    const url = new URL(origin);
    return url.origin === origin
      && LOOPBACK_HOSTS.has(appOrigin.hostname)
      && LOOPBACK_HOSTS.has(url.hostname)
      && url.protocol === appOrigin.protocol
      && url.port === appOrigin.port;
  } catch {
    return false;
  }
}
