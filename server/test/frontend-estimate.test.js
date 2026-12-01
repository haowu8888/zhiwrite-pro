import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointsController } from '../../public/assets/js/points.js';

function createHarness(t) {
  const originalDocument = globalThis.document;
  const badge = { textContent: '' };
  globalThis.document = { getElementById: () => badge };
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });
  const pending = [];
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise((resolve, reject) => {
    pending.push({ resolve, reject, signal: options.signal });
  }));
  const statuses = [];
  const controller = createPointsController({ state: { user: {} },
    setStatus: (message) => statuses.push(message) });
  return { badge, pending, statuses, controller };
}

function response(pointsRequired) {
  return { ok: true, status: 200, json: async () => ({ pointsRequired, balance: 5 }) };
}

test('new estimate cancels the old request and ignores its late response', async (t) => {
  const { badge, pending, controller } = createHarness(t);
  const oldRequest = controller.estimate('旧文本');
  const newRequest = controller.estimate('新文本');
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve(response(2));
  await newRequest;
  pending[0].resolve(response(1));
  await oldRequest;
  assert.equal(badge.textContent, '预计扣 2 积分');
});

test('clearing text invalidates an outstanding estimate', async (t) => {
  const { badge, pending, controller, statuses } = createHarness(t);
  const oldRequest = controller.estimate('旧文本');
  await controller.estimate('');
  pending[0].resolve(response(3));
  await oldRequest;
  assert.equal(badge.textContent, '预计扣 0 积分');
  assert.deepEqual(statuses, []);
});

test('input invalidation takes effect before the debounce sends another request', async (t) => {
  const { badge, pending, controller, statuses } = createHarness(t);
  const request = controller.estimate('旧文本');
  controller.invalidateEstimate();
  pending[0].resolve(response(3));
  await request;
  assert.equal(badge.textContent, '');
  assert.deepEqual(statuses, []);
});

test('current estimate errors propagate while a cancelled request cannot overwrite status', async (t) => {
  const { pending, controller } = createHarness(t);
  const oldRequest = controller.estimate('旧文本');
  const newRequest = controller.estimate('新文本');
  pending[0].reject(new Error('旧请求失败'));
  assert.equal(await oldRequest, null);
  pending[1].reject(new Error('当前请求失败'));
  await assert.rejects(newRequest, /当前请求失败/);
});
