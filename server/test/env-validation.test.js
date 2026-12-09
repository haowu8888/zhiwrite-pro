import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnvFrom } from '../src/config/env.js';

const VALID_ENV = Object.freeze({
  PORT: '3000',
  APP_ORIGIN: 'https://example.com',
  DATABASE_PATH: './data/app.sqlite',
  UPLOAD_DIR: './data/uploads'
});

test('valid environment is parsed into typed config', () => {
  const config = loadEnvFrom(VALID_ENV);

  assert.equal(config.port, 3000);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.appOrigin, 'https://example.com');
  assert.equal('aiApiKey' in config, false);
  assert.equal(config.exportTimeZone, 'Asia/Shanghai');
});

test('export time zone must be a valid IANA name', () => {
  assert.equal(loadEnvFrom({ ...VALID_ENV, EXPORT_TIME_ZONE: 'Europe/Berlin' }).exportTimeZone, 'Europe/Berlin');
  assert.throws(() => loadEnvFrom({ ...VALID_ENV, EXPORT_TIME_ZONE: 'Mars/Base' }), /EXPORT_TIME_ZONE/);
});

test('required runtime environment is enforced', () => {
  assert.throws(() => loadEnvFrom({ ...VALID_ENV, DATABASE_PATH: '' }), /DATABASE_PATH/);
});

test('ai settings no longer come from the environment', () => {
  const config = loadEnvFrom({ ...VALID_ENV, AI_API_KEY: 'sk-ignored', AI_BASE_URL: 'not-a-url' });
  assert.equal(JSON.stringify(config).includes('sk-ignored'), false);
});

test('url and numeric environment values are validated', () => {
  assert.throws(() => loadEnvFrom({ ...VALID_ENV, APP_ORIGIN: 'not-url' }), /APP_ORIGIN/);
  assert.throws(() => loadEnvFrom({ ...VALID_ENV, PORT: '70000' }), /PORT/);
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
    assert.throws(() => loadEnvFrom({ ...VALID_ENV, APP_ORIGIN: value }), /APP_ORIGIN/);
  }
  for (const value of ['http://localhost/path', 'http://localhost?key=value', 'http://localhost#hash']) {
    assert.throws(() => loadEnvFrom({ ...VALID_ENV, APP_ORIGIN: value }), /APP_ORIGIN/);
  }
});

test('trust proxy hop count defaults to zero and rejects invalid values', () => {
  assert.equal(loadEnvFrom(VALID_ENV).trustProxy, 0);
  assert.equal(loadEnvFrom({ ...VALID_ENV, TRUST_PROXY: '1' }).trustProxy, 1);
  for (const value of ['-1', 'true', '1.5', '11']) {
    assert.throws(() => loadEnvFrom({ ...VALID_ENV, TRUST_PROXY: value }), /TRUST_PROXY/);
  }
});
