import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnvFrom } from '../src/config/env.js';

const VALID_ENV = Object.freeze({
  PORT: '3000',
  APP_ORIGIN: 'https://example.com',
  DATABASE_PATH: './data/app.sqlite',
  UPLOAD_DIR: './data/uploads',
  AI_BASE_URL: 'https://api.example.com/v1',
  AI_MODEL: 'deepseek-chat',
  AI_API_KEY: 'sk-test',
  AI_TIMEOUT_MS: '60000'
});

test('valid environment is parsed into typed config', () => {
  const config = loadEnvFrom(VALID_ENV);

  assert.equal(config.port, 3000);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.appOrigin, 'https://example.com');
  assert.equal(config.aiTimeoutMs, 60000);
});

test('required runtime environment is enforced', () => {
  assert.throws(
    () => loadEnvFrom({ ...VALID_ENV, AI_API_KEY: '' }),
    /AI_API_KEY/
  );
});

test('url and numeric environment values are validated', () => {
  assert.throws(() => loadEnvFrom({ ...VALID_ENV, APP_ORIGIN: 'not-url' }), /APP_ORIGIN/);
  assert.throws(() => loadEnvFrom({ ...VALID_ENV, AI_TIMEOUT_MS: '10' }), /AI_TIMEOUT_MS/);
});

test('listen host is explicit and supports the container override', () => {
  for (const host of ['localhost', '::1', '0.0.0.0', '::']) {
    assert.equal(loadEnvFrom({ ...VALID_ENV, HOST: host }).host, host);
  }
  assert.throws(() => loadEnvFrom({ ...VALID_ENV, HOST: 'example.com' }), /HOST/);
});

test('default app origin follows the configured port', () => {
  const config = loadEnvFrom({ ...VALID_ENV, PORT: '3101', APP_ORIGIN: '' });
  assert.equal(config.appOrigin, 'http://127.0.0.1:3101');
});

test('runtime urls reject unsupported protocols and invalid origins', () => {
  for (const value of ['file:///tmp/app', 'ftp://example.com', 'https://user:pass@example.com']) {
    assert.throws(() => loadEnvFrom({ ...VALID_ENV, AI_BASE_URL: value }), /AI_BASE_URL/);
  }
  for (const value of ['http://localhost/path', 'http://localhost?key=value', 'http://localhost#hash']) {
    assert.throws(() => loadEnvFrom({ ...VALID_ENV, APP_ORIGIN: value }), /APP_ORIGIN/);
  }
});
