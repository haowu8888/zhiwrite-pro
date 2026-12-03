import { mkdirSync } from 'node:fs';
import { loadEnv } from './config/env.js';
import { openDatabase } from './db/connection.js';
import { migrate } from './db/migrate.js';
import { createApp } from './app.js';
import { recoverInterruptedJobs } from './features/process/process.recovery.js';
import { recoverInterruptedPapers } from './features/papers/paper.repository.js';
import { consoleLogger, logError } from './shared/logger.js';

const config = loadEnv();
mkdirSync(config.uploadDir, { recursive: true });

const db = openDatabase(config.databasePath);
migrate(db);

const app = createApp({ db, config });
const server = app.listen(config.port, config.host, () => {
  const recoveredJobs = recoverInterruptedJobs(db);
  if (recoveredJobs > 0) {
    consoleLogger.info({ event: 'process_jobs_interrupted', count: recoveredJobs });
  }
  const recoveredPapers = recoverInterruptedPapers(db);
  if (recoveredPapers > 0) {
    consoleLogger.info({ event: 'papers_interrupted', count: recoveredPapers });
  }
  console.log(`智写无忧 Pro listening on ${config.host}:${config.port}`);
});

let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await new Promise((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  });
  await app.locals.waitForJobs();
  db.close();
}

function handleShutdownError(err) {
  logError({ logger: consoleLogger, err, event: 'shutdown_failed', sensitiveValues: app.locals.sensitiveValues });
  process.exitCode = 1;
}

process.on('SIGINT', () => shutdown().catch(handleShutdownError));
process.on('SIGTERM', () => shutdown().catch(handleShutdownError));
