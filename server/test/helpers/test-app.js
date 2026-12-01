import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { openDatabase } from '../../src/db/connection.js';
import { migrate } from '../../src/db/migrate.js';

export const LOCAL_USER_EMAIL = 'local@zhiwrite.local';

export function createTestContext() {
  const root = mkdtempSync(join(tmpdir(), 'zw-test-'));
  const db = openDatabase(join(root, 'app.sqlite'));
  migrate(db);
  return { root, db };
}

export function createTestApp(overrides = {}) {
  const { root, db } = createTestContext();
  const config = {
    appOrigin: 'http://127.0.0.1',
    uploadDir: join(root, 'uploads'),
    aiBaseUrl: 'https://example.test/v1',
    aiModel: 'test-model',
    aiApiKey: 'test-ai-key',
    ...(overrides.config || {})
  };
  const aiFetch = overrides.aiFetch || (async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content: 'ok' } }] })
  }));

  return {
    root,
    db,
    app: createApp({
      db,
      config,
      aiFetch,
      logger: overrides.logger || { info() {}, error() {} }
    })
  };
}

export async function loginUser(context) {
  await request(context.app).get('/api/me').expect(200);
  return '';
}
