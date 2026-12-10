import dotenv from 'dotenv';
import { assertTimeZone } from '../shared/time.js';

dotenv.config();

// AI 模型配置在后台「AI 模型」里设置并保存在数据库，不再从环境变量读取。
const REQUIRED_KEYS = Object.freeze([
  'DATABASE_PATH',
  'UPLOAD_DIR'
]);
const LISTEN_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0', '::']);
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const MAX_PROXY_HOPS = 10;
const DEFAULT_EXPORT_TIME_ZONE = 'Asia/Shanghai';

export function loadEnv() {
  return loadEnvFrom(process.env);
}

export function loadEnvFrom(source) {
  const missing = REQUIRED_KEYS.filter((key) => !source[key]);
  if (missing.length > 0) {
    throw new Error(`缺少环境变量: ${missing.join(', ')}`);
  }

  validateNumber('PORT', source.PORT || String(DEFAULT_PORT), 1, 65535);
  const host = source.HOST || DEFAULT_HOST;
  const port = Number(source.PORT || DEFAULT_PORT);
  const appOrigin = source.APP_ORIGIN || `http://127.0.0.1:${port}`;
  if (!LISTEN_HOSTS.has(host)) {
    throw new Error('HOST 必须是回环地址，或容器使用的 0.0.0.0 / ::');
  }
  validateUrl('APP_ORIGIN', appOrigin);
  validateNumber('TRUST_PROXY', source.TRUST_PROXY || '0', 0, MAX_PROXY_HOPS);
  const exportTimeZone = source.EXPORT_TIME_ZONE || DEFAULT_EXPORT_TIME_ZONE;
  validateTimeZone('EXPORT_TIME_ZONE', exportTimeZone);
  const pass = loadPassConfig(source);

  return {
    host,
    port,
    appOrigin: new URL(appOrigin).origin,
    databasePath: source.DATABASE_PATH,
    uploadDir: source.UPLOAD_DIR,
    trustProxy: Number(source.TRUST_PROXY || 0),
    exportTimeZone,
    pass
  };
}

// 接入 Haowu 通行证：三个变量要么都填（登录和积分走通行证），要么都不填（本站账号和积分）。
const PASS_KEYS = Object.freeze(['PASS_URL', 'PASS_CLIENT_ID', 'PASS_CLIENT_SECRET']);

function loadPassConfig(source) {
  const present = PASS_KEYS.filter((key) => source[key]);
  if (present.length === 0) return null;
  if (present.length < PASS_KEYS.length) {
    throw new Error(`接入通行证需要同时设置 ${PASS_KEYS.join('、')}，当前缺少 ${PASS_KEYS.filter((key) => !source[key]).join('、')}`);
  }
  validateUrl('PASS_URL', source.PASS_URL);
  return {
    url: source.PASS_URL.replace(/\/+$/, ''),
    clientId: source.PASS_CLIENT_ID,
    clientSecret: source.PASS_CLIENT_SECRET
  };
}

function validateUrl(name, value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Invalid HTTP URL');
    }
    if (name === 'APP_ORIGIN' && (url.pathname !== '/' || url.search || url.hash)) {
      throw new Error('Invalid origin');
    }
  } catch {
    throw new Error(`${name} 必须是有效 HTTP(S) URL，APP_ORIGIN 不得包含路径或查询参数`);
  }
}

function validateTimeZone(name, value) {
  try {
    assertTimeZone(value);
  } catch {
    throw new Error(`${name} 必须是有效的 IANA 时区名，例如 Asia/Shanghai`);
  }
}

function validateNumber(name, value, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${name} 必须是 ${min}-${max} 范围内的整数`);
  }
}
