import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp } from './helpers/test-app.js';

const VALID_INPUT = Object.freeze({
  baseUrl: 'https://llm.example.com/v1',
  model: 'glm-new',
  apiKey: 'sk-browser-config-1234',
  timeoutSeconds: 120
});

function capturingAi(calls, content = '改写结果') {
  return async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) };
  };
}

function unconfigured(t, overrides = {}) {
  const context = createTestApp({ ai: false, ...overrides });
  t.after(() => context.db.close());
  return context;
}

test('processing fails clearly before creating a job when AI is not configured', async (t) => {
  const { app, db } = unconfigured(t);
  const me = await request(app).get('/api/me').expect(200);
  assert.equal(me.body.aiConfigured, false);
  const response = await request(app).post('/api/process/jobs').send({ text: '原文' }).expect(503);
  assert.equal(response.body.code, 'AI_NOT_CONFIGURED');
  await request(app).post('/api/process').send({ text: '原文' }).expect(503);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM process_jobs').get().total, 0);
  assert.equal(me.body.user.pointsBalance, 2);
});

test('admin saves AI settings from the browser and the key is never returned', async (t) => {
  const calls = [];
  const { app, db } = unconfigured(t, { aiFetch: capturingAi(calls) });
  const empty = await request(app).get('/api/admin/ai-settings').expect(200);
  assert.deepEqual(empty.body.settings, { configured: false });

  const missingKey = await request(app).put('/api/admin/ai-settings')
    .send({ ...VALID_INPUT, apiKey: '' }).expect(400);
  assert.equal(missingKey.body.code, 'AI_API_KEY_INVALID');
  const saved = await request(app).put('/api/admin/ai-settings').send(VALID_INPUT).expect(200);
  assert.equal(saved.body.settings.apiKeyHint, 'sk-…1234');
  assert.equal(saved.body.settings.timeoutSeconds, 120);
  const fetched = await request(app).get('/api/admin/ai-settings').expect(200);
  assert.doesNotMatch(JSON.stringify(fetched.body), /browser-config/);

  await request(app).post('/api/process').send({ text: '原文' }).expect(200);
  assert.equal(calls[0].url, 'https://llm.example.com/v1/chat/completions');
  assert.equal(calls[0].body.model, 'glm-new');
  assert.equal(calls[0].auth, 'Bearer sk-browser-config-1234');

  const audit = db.prepare("SELECT detail_json FROM audit_logs WHERE action = 'ai_settings_updated'").get();
  assert.doesNotMatch(audit.detail_json, /sk-browser/);
  assert.match(audit.detail_json, /"apiKeyChanged":true/);
});

test('a blank key keeps the saved key while other fields change', async (t) => {
  const calls = [];
  const { app } = unconfigured(t, { aiFetch: capturingAi(calls) });
  await request(app).put('/api/admin/ai-settings').send(VALID_INPUT).expect(200);
  await request(app).put('/api/admin/ai-settings')
    .send({ ...VALID_INPUT, apiKey: '', model: 'glm-other' }).expect(200);
  await request(app).post('/api/process').send({ text: '原文' }).expect(200);
  assert.equal(calls[0].body.model, 'glm-other');
  assert.equal(calls[0].auth, 'Bearer sk-browser-config-1234');
});

test('invalid settings are rejected with field specific errors', async (t) => {
  const { app } = unconfigured(t);
  const cases = [
    [{ baseUrl: 'ftp://llm.example.com' }, 'AI_BASE_URL_INVALID'],
    [{ baseUrl: 'https://u:p@llm.example.com' }, 'AI_BASE_URL_INVALID'],
    [{ model: ' ' }, 'AI_MODEL_INVALID'],
    [{ timeoutSeconds: 0 }, 'AI_TIMEOUT_INVALID'],
    [{ timeoutSeconds: 301 }, 'AI_TIMEOUT_INVALID'],
    [{ apiKey: 'sk with space' }, 'AI_API_KEY_INVALID']
  ];
  for (const [patch, code] of cases) {
    const response = await request(app).put('/api/admin/ai-settings').send({ ...VALID_INPUT, ...patch }).expect(400);
    assert.equal(response.body.code, code);
  }
});

test('connection test uses unsaved form values and does not persist them', async (t) => {
  const calls = [];
  const { app } = unconfigured(t, { aiFetch: capturingAi(calls, '连接成功') });
  const result = await request(app).post('/api/admin/ai-settings/test').send(VALID_INPUT).expect(200);
  assert.equal(result.body.reply, '连接成功');
  assert.equal(typeof result.body.latencyMs, 'number');
  assert.equal(calls[0].auth, 'Bearer sk-browser-config-1234');
  const settings = await request(app).get('/api/admin/ai-settings').expect(200);
  assert.equal(settings.body.settings.configured, false);
});

test('connection test reports upstream authentication failures', async (t) => {
  const { app } = unconfigured(t, {
    aiFetch: async () => ({ ok: false, status: 401, text: async () => '' })
  });
  const response = await request(app).post('/api/admin/ai-settings/test').send(VALID_INPUT).expect(502);
  assert.equal(response.body.code, 'AI_AUTH_FAILED');
});

test('regular users cannot read or change AI settings', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const register = await request(context.rawApp).post('/api/auth/register')
    .send({ email: 'eve@example.com', password: 'eve-password' }).expect(201);
  const cookie = register.headers['set-cookie'][0].split(';')[0];
  await request(context.rawApp).get('/api/admin/ai-settings').set('Cookie', cookie).expect(403);
  await request(context.rawApp).put('/api/admin/ai-settings').set('Cookie', cookie).send(VALID_INPUT).expect(403);
  await request(context.rawApp).post('/api/admin/ai-settings/test').set('Cookie', cookie).send(VALID_INPUT).expect(403);
  await request(context.rawApp).post('/api/admin/ai-settings/models').set('Cookie', cookie).send(VALID_INPUT).expect(403);
});

test('logs redact the AI key saved from the browser', async (t) => {
  const entries = [];
  const logger = { info() {}, error(entry) { entries.push(JSON.stringify(entry)); } };
  const { app } = unconfigured(t, {
    logger,
    aiFetch: async () => { throw new Error('upstream rejected sk-browser-config-1234'); }
  });
  await request(app).put('/api/admin/ai-settings').send(VALID_INPUT).expect(200);
  await request(app).post('/api/process').send({ text: '原文' }).expect(500);
  assert.ok(entries.length > 0);
  assert.ok(entries.every((entry) => !entry.includes('sk-browser-config-1234')));
  assert.ok(entries.some((entry) => entry.includes('[REDACTED]')));
});

function modelsAi(calls, body, status = 200) {
  return async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.Authorization });
    return { ok: status < 400, status, text: async () => JSON.stringify(body) };
  };
}

test('model list is fetched from the OpenAI compatible endpoint and sorted', async (t) => {
  const calls = [];
  const body = { data: [{ id: 'glm-4' }, { id: 'deepseek-chat' }, { id: 'glm-4' }, { object: 'model' }] };
  const { app } = unconfigured(t, { aiFetch: modelsAi(calls, body) });
  const response = await request(app).post('/api/admin/ai-settings/models')
    .send({ baseUrl: 'https://llm.example.com/v1/', apiKey: 'sk-list-1' }).expect(200);
  assert.deepEqual(response.body.models, ['deepseek-chat', 'glm-4']);
  assert.deepEqual(calls[0], { url: 'https://llm.example.com/v1/models', method: 'GET', auth: 'Bearer sk-list-1' });
  await request(app).post('/api/admin/ai-settings/models')
    .send({ baseUrl: 'https://llm.example.com/v1/chat/completions', apiKey: 'sk-list-1' }).expect(200);
  assert.equal(calls[1].url, 'https://llm.example.com/v1/models');
});

test('model list uses the saved key when the key field is blank', async (t) => {
  const calls = [];
  const { app } = unconfigured(t, { aiFetch: modelsAi(calls, { data: [{ id: 'm1' }] }) });
  const missing = await request(app).post('/api/admin/ai-settings/models')
    .send({ baseUrl: 'https://llm.example.com/v1' }).expect(400);
  assert.equal(missing.body.code, 'AI_API_KEY_INVALID');
  await request(app).put('/api/admin/ai-settings').send(VALID_INPUT).expect(200);
  await request(app).post('/api/admin/ai-settings/models')
    .send({ baseUrl: 'https://other.example.com/v1', apiKey: '' }).expect(200);
  assert.equal(calls.at(-1).auth, 'Bearer sk-browser-config-1234');
  assert.equal(calls.at(-1).url, 'https://other.example.com/v1/models');
});

test('model list reports auth failures and unsupported formats explicitly', async (t) => {
  const auth = unconfigured(t, { aiFetch: modelsAi([], {}, 401) });
  const denied = await request(auth.app).post('/api/admin/ai-settings/models')
    .send({ baseUrl: 'https://llm.example.com/v1', apiKey: 'sk-x' }).expect(502);
  assert.equal(denied.body.code, 'AI_AUTH_FAILED');
  const odd = unconfigured(t, { aiFetch: modelsAi([], { models: ['a'] }) });
  const unsupported = await request(odd.app).post('/api/admin/ai-settings/models')
    .send({ baseUrl: 'https://llm.example.com/v1', apiKey: 'sk-x' }).expect(502);
  assert.equal(unsupported.body.code, 'AI_MODELS_UNSUPPORTED');
});

function networkFailure() {
  const cause = Object.assign(new Error('Client network socket disconnected before secure TLS connection was established'), { code: 'ECONNRESET' });
  return async () => { throw new TypeError('fetch failed', { cause }); };
}

test('network failures are reported as AI_NETWORK_ERROR for rewriting and model listing', async (t) => {
  const { app, db } = createTestApp({ aiFetch: networkFailure() });
  t.after(() => db.close());
  const processed = await request(app).post('/api/process').send({ text: '原文' }).expect(502);
  assert.equal(processed.body.code, 'AI_NETWORK_ERROR');
  assert.match(processed.body.message, /ECONNRESET/);
  const job = db.prepare('SELECT status, error_message FROM process_jobs').get();
  assert.equal(job.status, 'failed');
  assert.match(job.error_message, /连不上 AI 接口/);
  const listed = await request(app).post('/api/admin/ai-settings/models')
    .send({ baseUrl: 'https://llm.example.com/v1', apiKey: 'sk-x' }).expect(502);
  assert.equal(listed.body.code, 'AI_NETWORK_ERROR');
});
