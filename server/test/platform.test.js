import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { createTestApp, loginUser } from './helpers/test-app.js';
import { expireRechargeOrders } from '../src/features/recharge/recharge.expire.js';
import { maintainDatabase } from '../src/db/maintenance.js';

test('security headers and request id are applied', async () => {
  const context = createTestApp();

  const response = await request(context.app).get('/health').expect(200);

  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['x-frame-options'], 'DENY');
  assert.match(response.headers['content-security-policy'], /default-src 'self'/);
  assert.match(response.headers['permissions-policy'], /camera=\(\)/);
  assert.match(response.headers['x-request-id'], /.+/);
  context.db.close();
});

test('disallowed origin is rejected by cors policy', async () => {
  const context = createTestApp({
    config: { appOrigin: 'http://allowed.example' }
  });

  const response = await request(context.app)
    .get('/health')
    .set('Origin', 'http://evil.example')
    .expect(403);

  assert.equal(response.body.code, 'ORIGIN_FORBIDDEN');
  assert.equal(typeof response.body.message, 'string');
  assert.equal(typeof response.body.requestId, 'string');

  context.db.close();
});

test('api errors use stable code and request id', async () => {
  const context = createTestApp();
  await loginUser(context);

  const response = await request(context.app)
    .post('/api/process/estimate')
    .send({ text: '' })
    .expect(400);

  assert.equal(response.body.code, 'BAD_REQUEST');
  assert.equal(typeof response.body.message, 'string');
  assert.equal(typeof response.body.requestId, 'string');
  context.db.close();
});

test('unknown api routes return stable json errors', async () => {
  const context = createTestApp();

  const response = await request(context.app).get('/api/not-found').expect(404);

  assert.equal(response.body.code, 'NOT_FOUND');
  assert.equal(typeof response.body.message, 'string');
  assert.equal(typeof response.body.requestId, 'string');
  context.db.close();
});

test('request logger records structured entries', async () => {
  const logs = [];
  const context = createTestApp({
    logger: { info: (entry) => logs.push(entry), error: (entry) => logs.push(entry) }
  });

  await request(context.app).get('/health').expect(200);

  assert.equal(logs.some((entry) => entry.event === 'request_completed'), true);
  assert.equal(typeof logs[0].requestId, 'string');
  context.db.close();
});

test('expired recharge orders are persisted as expired', async () => {
  const context = createTestApp();
  await loginUser(context);
  const order = await request(context.app)
    .post('/api/recharge/orders')
    .send({ packageId: 'starter' });

  context.db.prepare(`
    UPDATE recharge_orders
    SET expires_at = '2000-01-01T00:00:00.000Z'
    WHERE id = ?
  `).run(order.body.order.id);

  const changed = expireRechargeOrders(context.db);
  const row = context.db
    .prepare('SELECT status FROM recharge_orders WHERE id = ?')
    .get(order.body.order.id);

  assert.equal(changed, 1);
  assert.equal(row.status, 'expired');
  context.db.close();
});

test('database maintenance runs integrity check and checkpoint', () => {
  const context = createTestApp();

  const result = maintainDatabase(context.db);

  assert.equal(result.integrity, 'ok');
  assert.equal(Number.isInteger(result.checkpointBusy), true);
  context.db.close();
});

test('deployment files document volumes and production env', () => {
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  const compose = readFileSync('docker-compose.yml', 'utf8');
  const productionEnv = readFileSync('.env.production.example', 'utf8');
  const packageJson = readFileSync('package.json', 'utf8');

  assert.match(packageJson, /"start":\s*"node --no-warnings server\/src\/server\.js"/);
  assert.match(dockerfile, /"run",\s*"start"/);
  assert.match(compose, /healthcheck:/);
  assert.match(compose, /data:/);
  assert.match(compose, /backups:/);
  assert.doesNotMatch(productionEnv, /AI_API_KEY=/);
  assert.doesNotMatch(productionEnv, /SMTP_/);
  assert.doesNotMatch(productionEnv, /JWT_SECRET=/);
});
