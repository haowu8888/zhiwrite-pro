import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { openDatabase } from '../../src/db/connection.js';
import { migrate } from '../../src/db/migrate.js';
import { createAuthService } from '../../src/features/auth/auth.service.js';
import { createPointsService } from '../../src/features/points/points.service.js';
import { SESSION_COOKIE } from '../../src/shared/cookies.js';

export const TEST_USER_EMAIL = 'admin@test.local';
export const TEST_USER_PASSWORD = 'test-admin-password';
const TEST_SALT = randomBytes(16);
const TEST_PASSWORD_HASH = ['scrypt', TEST_SALT.toString('base64'),
  scryptSync(TEST_USER_PASSWORD, TEST_SALT, 64, { N: 16384, r: 8, p: 1 }).toString('base64')].join('$');

export function createTestContext() {
  const root = mkdtempSync(join(tmpdir(), 'zw-test-'));
  const db = openDatabase(join(root, 'app.sqlite'));
  migrate(db);
  return { root, db };
}

// 第一个创建的用户自动成为唯一管理员，与真实注册规则一致。
export const TEST_AI_SETTINGS = Object.freeze({
  baseUrl: 'https://example.test/v1',
  model: 'test-model',
  apiKey: 'test-ai-key',
  timeoutMs: 300000
});

export const TEST_PAYMENT_SETTINGS = Object.freeze({
  gatewayUrl: 'https://pay.example.test',
  pid: '1001',
  key: 'test-epay-secret-key',
  publicUrl: '',
  channels: ['wechat', 'alipay']
});

// 直接写库，绕过后台表单的取值范围校验（个别测试需要毫秒级超时）。
export function seedAiSettings(db, overrides = {}) {
  db.prepare(`
    INSERT INTO app_settings (key, value_json) VALUES ('ai', ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
  `).run(JSON.stringify({ ...TEST_AI_SETTINGS, ...overrides }));
}

export function seedPaymentSettings(db, overrides = {}) {
  db.prepare(`
    INSERT INTO app_settings (key, value_json) VALUES ('payment', ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
  `).run(JSON.stringify({ ...TEST_PAYMENT_SETTINGS, ...overrides }));
}

// 默认文献检索返回空结果，测试不访问真实 OpenAlex。
async function emptyScholarFetch() {
  return { ok: true, status: 200, text: async () => JSON.stringify({ results: [] }) };
}

async function defaultPaymentFetch(url) {
  const parsed = new URL(url);
  if (parsed.searchParams.get('act') === 'query') {
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ code: 1, pid: TEST_PAYMENT_SETTINGS.pid, active: 1, money: '12.34' })
    };
  }
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ code: 1, status: 0, msg: '未支付' })
  };
}

export function createUserSession(db, { email, passwordHash = TEST_PASSWORD_HASH }) {
  const authService = createAuthService({ db, pointsService: createPointsService({ db }) });
  const user = authService.createUserRecord({ email, passwordHash });
  const token = authService.createSession(user.id);
  return { user, cookie: `${SESSION_COOKIE}=${token}` };
}

// app 会给没有 Cookie 的请求自动带上默认管理员会话；rawApp 不做任何注入，用于验证鉴权本身。
export function createTestApp(overrides = {}) {
  const { root, db } = createTestContext();
  const config = {
    appOrigin: 'http://127.0.0.1',
    uploadDir: join(root, 'uploads'),
    exportTimeZone: 'Asia/Shanghai',
    ...(overrides.config || {})
  };
  const aiFetch = overrides.aiFetch || (async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content: 'ok' } }] })
  }));
  if (overrides.ai !== false) seedAiSettings(db, overrides.ai);
  if (overrides.payment !== false) seedPaymentSettings(db, overrides.payment);
  const rawApp = createApp({
    db,
    config,
    aiFetch,
    scholarFetch: overrides.scholarFetch || emptyScholarFetch,
    paymentFetch: overrides.paymentFetch || defaultPaymentFetch,
    passFetch: overrides.passFetch,
    logger: overrides.logger || { info() {}, error() {} },
    now: overrides.now
  });
  const session = overrides.seedUser === false
    ? { user: null, cookie: '' }
    : createUserSession(db, { email: TEST_USER_EMAIL });
  const app = Object.assign((req, res) => {
    if (session.cookie && !req.headers.cookie) req.headers.cookie = session.cookie;
    rawApp(req, res);
  }, { locals: rawApp.locals });

  return { root, db, app, rawApp, user: session.user, cookie: session.cookie };
}

export async function loginUser(context) {
  await request(context.app).get('/api/me').expect(200);
  return context.cookie;
}
