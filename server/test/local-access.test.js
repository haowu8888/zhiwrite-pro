import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { createTestApp } from './helpers/test-app.js';

test('loopback aliases can submit with the configured protocol and port', async (t) => {
  const context = createTestApp({ config: { appOrigin: 'http://localhost:3000' } });
  t.after(() => context.db.close());

  for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000']) {
    const response = await request(context.app)
      .post('/api/process/estimate')
      .set('Host', host)
      .set('Origin', `http://${host}`)
      .send({ text: '本地改写原文' })
      .expect(200);
    assert.equal(response.body.pointsRequired, 1);
    assert.equal(response.headers['access-control-allow-origin'], `http://${host}`);
  }
});

test('malicious host names are rejected even without an Origin header', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const usersBefore = context.db.prepare('SELECT COUNT(*) AS total FROM users').get().total;

  for (const host of ['evil.example', 'localhost.evil', 'evil.localhost', 'user@localhost', 'localhost/path']) {
    const response = await request(context.app).get('/api/admin/users')
      .set('Host', host).expect(403);
    assert.equal(response.body.code, 'HOST_FORBIDDEN');
    assert.ok(response.body.requestId);
  }
  assert.equal(context.db.prepare('SELECT COUNT(*) AS total FROM users').get().total, usersBefore);
});

test('local requests without Origin retain health and CLI API access', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  await request(context.app).get('/health').set('Host', '127.0.0.1:3000').expect(200);
  await request(context.app).get('/api/me').set('Host', 'localhost:3000').expect(200);
});

test('explicit default HTTP ports remain valid request hosts', async (t) => {
  const context = createTestApp({ config: { appOrigin: 'http://localhost' } });
  t.after(() => context.db.close());
  for (const host of ['localhost:80', '127.0.0.1:80', '[::1]:80']) {
    await request(context.app).get('/health').set('Host', host).expect(200);
  }
});

test('origin aliases reject different ports, protocols, suffixes and malformed origins', async (t) => {
  const context = createTestApp({ config: { appOrigin: 'http://localhost:3000' } });
  t.after(() => context.db.close());

  const origins = [
    'http://127.0.0.1:3001', 'https://localhost:3000', 'http://localhost.evil:3000',
    'http://evil.localhost:3000', 'null', 'http://localhost:3000/path'
  ];
  for (const origin of origins) {
    const response = await request(context.app).post('/api/process/estimate')
      .set('Origin', origin).send({ text: '原文' }).expect(403);
    assert.equal(response.body.code, 'ORIGIN_FORBIDDEN');
  }
});

test('configured external origins are matched exactly without allowing loopback aliases', async (t) => {
  const context = createTestApp({ config: { appOrigin: 'https://allowed.example' } });
  t.after(() => context.db.close());
  await request(context.app).get('/health')
    .set('Host', 'allowed.example').set('Origin', 'https://allowed.example').expect(200);
  await request(context.app).get('/health')
    .set('Origin', 'http://127.0.0.1').expect(403);
});

test('container deployment publishes the service on the host loopback interface', () => {
  const compose = readFileSync('docker-compose.yml', 'utf8');
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  assert.match(compose, /127\.0\.0\.1:3000:3000/);
  assert.match(compose, /HOST:\s*0\.0\.0\.0/);
  assert.match(dockerfile, /ENV HOST=0\.0\.0\.0/);
});
