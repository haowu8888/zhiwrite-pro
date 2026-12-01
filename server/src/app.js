import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuthService } from './features/auth/auth.service.js';
import { createPointsService } from './features/points/points.service.js';
import { createPointsRoutes } from './features/points/points.routes.js';
import { createRechargeService } from './features/recharge/recharge.service.js';
import { createRechargeRoutes } from './features/recharge/recharge.routes.js';
import { createAdminService } from './features/admin/admin.service.js';
import { createAdminRoutes } from './features/admin/admin.routes.js';
import { createProcessService } from './features/process/process.service.js';
import { createProcessRoutes } from './features/process/process.routes.js';
import { createErrorMiddleware, notFound } from './shared/errors.js';
import { createLocalAuth, requireAdmin } from './shared/auth.js';
import { consoleLogger, requestContext } from './shared/logger.js';
import { corsGuard, securityHeaders } from './shared/security.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, '..', '..', 'public');

export function createApp({ db, config, aiFetch = fetch, logger = consoleLogger }) {
  const app = express();
  const sensitiveValues = [config.aiApiKey];
  app.use(requestContext({ logger, sensitiveValues }));
  app.use(securityHeaders);
  app.use(corsGuard(config));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(publicDir));

  const pointsService = createPointsService({ db });
  const authService = createAuthService({ db, pointsService });
  const rechargeService = createRechargeService({ db });
  const adminService = createAdminService({ db, config, pointsService });
  const processService = createProcessService({ db, config, pointsService, aiFetch, logger });
  app.locals.waitForJobs = () => processService.waitForIdle();
  const authMiddleware = createLocalAuth(authService);

  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use('/api/me', authMiddleware, (req, res) => {
    res.json({ user: authService.getUser(Number(req.user.id)) });
  });
  app.use('/api/points', authMiddleware, createPointsRoutes({ pointsService }));
  app.use('/api/recharge', authMiddleware, createRechargeRoutes({ rechargeService, config }));
  app.use('/api/process', authMiddleware, createProcessRoutes({ processService }));
  app.use('/api/admin', authMiddleware, requireAdmin, createAdminRoutes({ adminService }));
  app.use('/api', (req, res, next) => next(notFound()));
  app.use(createErrorMiddleware({ logger, sensitiveValues }));

  return app;
}
