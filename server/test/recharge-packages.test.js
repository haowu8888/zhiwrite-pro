import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp, createUserSession } from './helpers/test-app.js';

const PACKAGES_URL = '/api/admin/recharge-packages';

test('defaults are used until the admin saves custom packages', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const initial = await request(context.app).get(PACKAGES_URL).expect(200);
  assert.equal(initial.body.customized, false);
  assert.deepEqual(initial.body.packages.map((item) => item.id), ['starter', 'standard', 'pro']);

  const saved = await request(context.app).put(PACKAGES_URL).send({
    packages: [
      { id: 'starter', name: '体验包', price: '9.90', points: 10 },
      { id: 'standard', name: '标准包', price: '19.9', points: 35 },
      { name: '年度包', price: '199', points: 500 }
    ]
  }).expect(200);
  const [kept, repriced, added] = saved.body.packages;
  assert.equal(kept.id, 'starter');
  assert.equal(kept.name, '体验包');
  assert.notEqual(repriced.id, 'standard');
  assert.equal(repriced.amountCents, 1990);
  assert.match(added.id, /^pkg-[a-f0-9]{12}$/);
  assert.equal(added.amountCents, 19900);

  const listed = await request(context.app).get('/api/recharge/packages').expect(200);
  assert.deepEqual(listed.body.packages, saved.body.packages);
  const audit = context.db.prepare("SELECT COUNT(*) AS total FROM audit_logs WHERE action = 'recharge_packages_updated'").get();
  assert.equal(audit.total, 1);
});

test('orders charge the configured price and reject stale package ids', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const saved = await request(context.app).put(PACKAGES_URL).send({
    packages: [{ id: 'standard', name: '标准包', price: '12.34', points: 20 }]
  }).expect(200);

  const stale = await request(context.app).post('/api/recharge/orders')
    .send({ packageId: 'standard', paymentMethod: 'wechat' }).expect(400);
  assert.equal(stale.body.code, 'PACKAGE_NOT_FOUND');

  const created = await request(context.app).post('/api/recharge/orders')
    .send({ packageId: saved.body.packages[0].id, paymentMethod: 'wechat' }).expect(201);
  assert.equal(created.body.order.amountCents, 1234);
  assert.equal(created.body.order.points, 20);
  assert.match(created.body.payUrl, /money=12\.34/);
});

test('invalid packages are rejected and only admins can edit', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const bad = [
    [],
    Array.from({ length: 7 }, () => ({ name: 'x', price: '1', points: 1 })),
    [{ name: '', price: '1', points: 1 }],
    [{ name: 'x'.repeat(21), price: '1', points: 1 }],
    [{ name: 'a', price: '0', points: 1 }],
    [{ name: 'a', price: '1.234', points: 1 }],
    [{ name: 'a', price: '10000.01', points: 1 }],
    [{ name: 'a', price: '1', points: 0 }],
    [{ name: 'a', price: '1', points: 2.5 }]
  ];
  for (const packages of bad) {
    await request(context.app).put(PACKAGES_URL).send({ packages }).expect(400);
  }
  const user = createUserSession(context.db, { email: 'u@test.local' });
  await request(context.rawApp).put(PACKAGES_URL).set('Cookie', user.cookie)
    .send({ packages: [{ name: 'a', price: '1', points: 1 }] }).expect(403);
  const after = await request(context.app).get(PACKAGES_URL).expect(200);
  assert.equal(after.body.customized, false);
});

test('duplicate ids in one save get distinct ids', async (t) => {
  const context = createTestApp();
  t.after(() => context.db.close());
  const saved = await request(context.app).put(PACKAGES_URL).send({
    packages: [
      { id: 'starter', name: '入门包', price: '9.90', points: 10 },
      { id: 'starter', name: '入门包副本', price: '9.90', points: 10 }
    ]
  }).expect(200);
  const ids = saved.body.packages.map((item) => item.id);
  assert.equal(new Set(ids).size, 2);
  assert.equal(ids[0], 'starter');
});
