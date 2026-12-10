import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, loginUser } from './helpers/test-app.js';
import { serializeError } from '../src/shared/logger.js';

const JSON_LIMIT_BYTES = 1024 * 1024;
const TEST_API_KEY = 'test-ai-key';
const TEST_TOKEN = 'sensitive-access-token';
const TEST_PASSWORD = 'sensitive-password';
const TEST_CODE = '654321';

test('malformed JSON returns a stable 400 without logging its body', async (t) => {
  const logs = [];
  const context = createTestApp({
    logger: { info: (entry) => logs.push(entry), error: (entry) => logs.push(entry) }
  });
  t.after(() => context.db.close());

  const response = await request(context.app).post('/api/process/estimate')
    .set('Content-Type', 'application/json').send('{ private payload').expect(400);

  assert.equal(response.body.code, 'INVALID_JSON');
  assert.ok(response.body.requestId);
  assert.equal(logs.some((entry) => entry.event === 'request_failed'), false);
  assert.equal(JSON.stringify(logs).includes('private payload'), false);
});

test('JSON body exceeding the existing limit returns a stable 413', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());

  const response = await request(context.app).post('/api/process/estimate')
    .send({ text: 'x'.repeat(JSON_LIMIT_BYTES) }).expect(413);

  assert.equal(response.body.code, 'PAYLOAD_TOO_LARGE');
  assert.ok(response.body.requestId);
});

test('unknown database errors log their cause and stack with secrets redacted', async (t) => {
  const logs = [];
  const context = createTestApp({
    logger: { info: (entry) => logs.push(entry), error: (entry) => logs.push(entry) }
  });
  t.after(() => context.db.close());
  await loginUser(context);
  context.db.exec(`
    CREATE TRIGGER block_ledger_insert
    BEFORE INSERT ON point_ledger
    BEGIN
      SELECT RAISE(ABORT, 'database write failed ${TEST_API_KEY} token=${TEST_TOKEN} password=${TEST_PASSWORD} 验证码=${TEST_CODE}');
    END;
  `);

  const adjustPath = `/api/admin/users/${context.user.id}/adjust-points`;
  const response = await request(context.app)
    .post(`${adjustPath}?token=${TEST_TOKEN}`)
    .set('Authorization', `Bearer ${TEST_TOKEN}`)
    .send({ points: 1, reason: '补偿', private: TEST_PASSWORD }).expect(500);

  assert.equal(response.body.code, 'INTERNAL_ERROR');
  const failure = logs.find((entry) => entry.event === 'request_failed');
  assert.ok(failure);
  assert.equal(failure.requestId, response.body.requestId);
  assert.equal(failure.path, adjustPath);
  assert.match(failure.error.message, /database write failed/);
  assert.match(failure.error.stack, /points\.service\.js/);
  const loggedText = JSON.stringify(logs);
  for (const value of [TEST_API_KEY, TEST_TOKEN, TEST_PASSWORD, TEST_CODE]) {
    assert.equal(loggedText.includes(value), false);
  }
  assert.equal(loggedText.includes('Authorization'), false);
  assert.equal(loggedText.includes('private'), false);
});

test('nested causes and aggregate errors retain diagnostics with secrets redacted', () => {
  const cause = new Error(`upstream authorization: Bearer ${TEST_TOKEN}`);
  const primary = new Error(`password="${TEST_PASSWORD}"`, { cause });
  const failure = new AggregateError([
    primary, new Error(`https://user:${TEST_PASSWORD}@example.invalid/path`)
  ], `API key: ${TEST_API_KEY}`);

  const details = serializeError(failure, [TEST_API_KEY]);

  assert.equal(details.name, 'AggregateError');
  assert.equal(details.errors[0].cause.name, 'Error');
  const text = JSON.stringify(details);
  for (const value of [TEST_API_KEY, TEST_TOKEN, TEST_PASSWORD]) {
    assert.equal(text.includes(value), false);
  }
  assert.match(details.errors[0].cause.message, /upstream/);
});

test('cyclic error causes are exposed without breaking the error logger', () => {
  const error = new Error('cyclic test failure');
  error.cause = error;

  const details = serializeError(error);

  assert.equal(details.cause.name, 'CircularErrorReference');
  assert.match(details.stack, /cyclic test failure/);
});
