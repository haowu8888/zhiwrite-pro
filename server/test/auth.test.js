import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, LOCAL_USER_EMAIL } from './helpers/test-app.js';

test('local account is created automatically with welcome points', async () => {
  const { app, db } = createTestApp();

  const response = await request(app).get('/api/me').expect(200);

  assert.equal(response.body.user.email, LOCAL_USER_EMAIL);
  assert.equal(response.body.user.role, 'admin');
  assert.equal(response.body.user.pointsBalance, 2);

  const ledger = db
    .prepare('SELECT type, points FROM point_ledger')
    .all()
    .map((row) => ({ ...row }));
  assert.deepEqual(ledger, [{ type: 'grant', points: 2 }]);

  db.close();
});

test('email auth endpoints are removed', async () => {
  const { app, db } = createTestApp();

  await request(app).post('/api/auth/send-code').send({ email: 'a@example.com' }).expect(404);
  await request(app).post('/api/auth/verify-code').send({ email: 'a@example.com' }).expect(404);
  await request(app).post('/api/auth/logout').expect(404);

  db.close();
});
