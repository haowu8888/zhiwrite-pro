import dotenv from 'dotenv';

dotenv.config();

const REQUIRED_KEYS = Object.freeze([
  'DATABASE_PATH',
  'UPLOAD_DIR',
  'AI_BASE_URL',
  'AI_MODEL',
  'AI_API_KEY'
]);
const LISTEN_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0', '::']);
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;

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
  validateUrl('AI_BASE_URL', source.AI_BASE_URL);
  validateNumber('AI_TIMEOUT_MS', source.AI_TIMEOUT_MS || '60000', 1000, 300000);

  return {
    host,
    port,
    appOrigin: new URL(appOrigin).origin,
    databasePath: source.DATABASE_PATH,
    uploadDir: source.UPLOAD_DIR,
    aiBaseUrl: source.AI_BASE_URL,
    aiModel: source.AI_MODEL,
    aiApiKey: source.AI_API_KEY,
    aiTimeoutMs: Number(source.AI_TIMEOUT_MS || 60000)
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

function validateNumber(name, value, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${name} 必须是 ${min}-${max} 范围内的整数`);
  }
}
