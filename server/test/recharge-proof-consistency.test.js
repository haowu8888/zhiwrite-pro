import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { createTestApp, loginUser } from './helpers/test-app.js';
import { createRechargeRoutes } from '../src/features/recharge/recharge.routes.js';
import { createRechargeService } from '../src/features/recharge/recharge.service.js';
import { createErrorMiddleware } from '../src/shared/errors.js';

const EXPIRED_AT = '2000-01-01T00:00:00.000Z';
const WRITE_FAILURE = 'injected proof database failure';
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00
]);

async function createContext(t) {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);
  return context;
}

async function createOrder({ app }) {
  const response = await request(app)
    .post('/api/recharge/orders').send({ packageId: 'starter' }).expect(201);
  return response.body.order;
}

function uploadProof(app, orderId) {
  return request(app).post(`/api/recharge/orders/${orderId}/proof`)
    .field('paymentMethod', 'wechat').attach('proof', PNG_BYTES, 'proof.png');
}

function storedProofs({ root }) {
  return readdirSync(join(root, 'uploads', 'recharge-proofs'));
}

function rawOrder({ db }, orderId) {
  return db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(orderId);
}

test('expired and missing orders reject proof without saving a file', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  context.db.prepare('UPDATE recharge_orders SET expires_at = ? WHERE id = ?')
    .run(EXPIRED_AT, order.id);

  await uploadProof(context.app, order.id).expect(400);
  await uploadProof(context.app, 'missing').expect(400);

  assert.deepEqual(storedProofs(context), []);
  assert.equal(rawOrder(context, order.id).proof_file_path, null);
});

test('duplicate proof upload preserves the first file and rejects the second', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  await uploadProof(context.app, order.id).expect(200);
  const original = rawOrder(context, order.id);
  const originalFiles = storedProofs(context);

  await uploadProof(context.app, order.id).expect(400);

  assert.deepEqual(storedProofs(context), originalFiles);
  assert.deepEqual(rawOrder(context, order.id), original);
});

test('concurrent proof uploads commit one file and clean up the losing upload', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  const responses = await Promise.all([
    uploadProof(context.app, order.id), uploadProof(context.app, order.id)
  ]);

  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 400]);
  const persisted = rawOrder(context, order.id);
  assert.equal(persisted.status, 'proof_uploaded');
  const files = storedProofs(context);
  assert.equal(files.length, 1);
  assert.equal(persisted.proof_file_path, join(context.root, 'uploads', 'recharge-proofs', files[0]));
});

test('proof database failure removes the file and leaves the order pending', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  context.db.exec(`
    CREATE TRIGGER reject_proof_write
    BEFORE UPDATE OF proof_file_path ON recharge_orders
    BEGIN SELECT RAISE(ABORT, '${WRITE_FAILURE}'); END;
  `);

  await uploadProof(context.app, order.id).expect(500);

  assert.deepEqual(storedProofs(context), []);
  assert.equal(rawOrder(context, order.id).proof_file_path, null);
  assert.equal(rawOrder(context, order.id).status, 'pending_payment');
});

test('ignored proof update rejects success and removes the uncommitted file', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  context.db.exec(`
    CREATE TRIGGER skip_proof_write
    BEFORE UPDATE OF proof_file_path ON recharge_orders
    BEGIN SELECT RAISE(IGNORE); END;
  `);

  await uploadProof(context.app, order.id).expect(400);

  assert.deepEqual(storedProofs(context), []);
  assert.equal(rawOrder(context, order.id).proof_file_path, null);
});

test('order expiry after preflight is rechecked by the conditional proof update', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  const service = createRechargeService({ db: context.db });
  const userId = context.db.prepare('SELECT id FROM users').get().id;
  service.assertProofUploadAllowed({ userId, orderId: order.id });
  context.db.prepare('UPDATE recharge_orders SET expires_at = ? WHERE id = ?')
    .run(EXPIRED_AT, order.id);

  assert.throws(() => service.attachProof({
    userId, orderId: order.id, filePath: 'uncommitted.png', paymentMethod: 'wechat'
  }), /已过期/);
  assert.equal(rawOrder(context, order.id).proof_file_path, null);
});

test('proof cleanup failure is logged with the database failure', async (t) => {
  const context = await createContext(t);
  const order = await createOrder(context);
  const errors = [];
  const logger = { error: (entry) => errors.push(entry) };
  const service = createRechargeService({ db: context.db });
  const userId = context.db.prepare('SELECT id FROM users').get().id;
  const app = express();
  app.use((req, res, next) => {
    req.user = { sub: userId };
    req.requestId = 'proof-cleanup-failure';
    next();
  });
  app.use('/api/recharge', createRechargeRoutes({
    config: { uploadDir: join(context.root, 'uploads') },
    rechargeService: {
      ...service,
      attachProof({ filePath }) {
        unlinkSync(filePath);
        throw new Error(WRITE_FAILURE);
      }
    }
  }));
  app.use(createErrorMiddleware({ logger }));

  await uploadProof(app, order.id).expect(500);

  assert.equal(errors.length, 1);
  assert.equal(errors[0].error.name, 'AggregateError');
  assert.equal(errors[0].error.errors[0].message, WRITE_FAILURE);
  assert.equal(errors[0].error.errors[1].code, 'ENOENT');
});
