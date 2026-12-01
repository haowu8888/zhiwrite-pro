import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import request from 'supertest';
import { createTestApp, loginUser, seedAiSettings } from './helpers/test-app.js';

const SERVER_TEST_TIMEOUT_MS = 15000;
const HOST = '127.0.0.1';
const SOURCE = '重启前原文';

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, resolve);
  });
  return server.address().port;
}

async function close(server) {
  server.closeAllConnections();
  await new Promise((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  });
}

function startInstance({ context, port, aiBaseUrl }) {
  const origin = `http://${HOST}:${port}`;
  seedAiSettings(context.db, { baseUrl: aiBaseUrl, apiKey: 'test-key', timeoutMs: 1000 });
  const child = spawn(process.execPath, ['--no-warnings', 'server/src/server.js'], {
    cwd: process.cwd(), windowsHide: true,
    env: { ...process.env, HOST, PORT: String(port), APP_ORIGIN: origin,
      DATABASE_PATH: join(context.root, 'app.sqlite'), UPLOAD_DIR: join(context.root, 'uploads') }
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const exited = once(child, 'exit');
  const ready = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.stdout.on('data', () => {
      if (output.includes('listening on')) resolve();
    });
    child.once('exit', (code) => reject(new Error(`server exited with ${code}: ${output}`)));
  });
  return { child, exited, ready, origin, output: () => output };
}

async function stopInstance(instance) {
  if (instance.child.exitCode !== null || instance.child.signalCode !== null) return;
  instance.child.kill();
  await instance.exited;
}

async function interruptedContext(t) {
  const context = createTestApp();
  t.after(() => context.db.close());
  await loginUser(context);
  const userId = context.db.prepare('SELECT id FROM users').get().id;
  const job = context.db.prepare(`
    INSERT INTO process_jobs (user_id, input_chars, input_text, status)
    VALUES (?, ?, ?, 'processing')
  `).run(userId, SOURCE.length, SOURCE);
  return { ...context, jobId: Number(job.lastInsertRowid) };
}

test('normal server startup recovers persisted jobs and accepts a new processing request',
  { timeout: SERVER_TEST_TIMEOUT_MS }, async (t) => {
    const context = await interruptedContext(t);
    const upstream = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '重启后改写' } }] }));
    });
    const upstreamPort = await listen(upstream);
    t.after(() => close(upstream));
    const reservation = createServer();
    const port = await listen(reservation);
    await close(reservation);
    const instance = startInstance({ context, port, aiBaseUrl: `http://${HOST}:${upstreamPort}/v1` });
    t.after(() => stopInstance(instance));
    await instance.ready;

    const recovered = await request(instance.origin).get(`/api/process/jobs/${context.jobId}`)
      .set('Cookie', context.cookie).expect(200);
    assert.equal(recovered.body.job.status, 'failed');
    assert.match(recovered.body.job.errorMessage, /服务重启/);
    assert.equal(recovered.body.job.inputText, SOURCE);
    const processed = await request(instance.origin).post('/api/process')
      .set('Cookie', context.cookie).send({ text: '新原文' }).expect(200);
    assert.equal(processed.body.output, '重启后改写');
    assert.equal(processed.body.pointsCharged, 1);
    assert.match(instance.output(), /process_jobs_interrupted/);
  });

test('a server that cannot bind its port leaves existing processing jobs untouched',
  { timeout: SERVER_TEST_TIMEOUT_MS }, async (t) => {
    const context = await interruptedContext(t);
    const occupied = createServer();
    const port = await listen(occupied);
    t.after(() => close(occupied));
    const instance = startInstance({ context, port, aiBaseUrl: `http://${HOST}:${port}/v1` });
    t.after(() => stopInstance(instance));
    const readinessFailure = assert.rejects(instance.ready, /server exited/);
    const [exitCode] = await instance.exited;
    await readinessFailure;
    assert.notEqual(exitCode, 0);
    assert.match(instance.output(), /EADDRINUSE/);
    assert.equal(context.db.prepare('SELECT status FROM process_jobs WHERE id = ?').get(context.jobId).status, 'processing');
  });
