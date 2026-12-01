import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuthService } from './features/auth/auth.service.js';
import { createAuthRoutes } from './features/auth/auth.routes.js';
import { createPointsService } from './features/points/points.service.js';
import { createPointsRoutes } from './features/points/points.routes.js';
import { createRechargeService } from './features/recharge/recharge.service.js';
import { createRechargeRoutes } from './features/recharge/recharge.routes.js';
import { createAdminService } from './features/admin/admin.service.js';
import { createAdminRoutes } from './features/admin/admin.routes.js';
import { createProcessService } from './features/process/process.service.js';
import { createProcessRoutes } from './features/process/process.routes.js';
import { createChatClient } from './features/process/ai.client.js';
import { createAiSettingsService } from './features/settings/ai-settings.service.js';
import { createAiSettingsRoutes } from './features/settings/settings.routes.js';
import { createModelLister } from './features/settings/ai-models.js';
import { createErrorMiddleware, notFound } from './shared/errors.js';
import { createSessionAuth, requireAdmin } from './shared/auth.js';
import { consoleLogger, requestContext } from './shared/logger.js';
import { corsGuard, securityHeaders } from './shared/security.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, '..', '..', 'public');

export function createApp({ db, config, aiFetch = fetch, logger = consoleLogger, now = () => new Date() }) {
  const app = express();
  app.set('trust proxy', config.trustProxy ?? 0);
  const aiSettings = createAiSettingsService({ db });
  const sensitiveValues = () => aiSettings.sensitiveValues();
  app.use(requestContext({ logger, sensitiveValues }));
  app.use(securityHeaders);
  app.use(corsGuard(config));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(publicDir));

  const pointsService = createPointsService({ db });
  const authService = createAuthService({ db, pointsService, now });
  const rechargeService = createRechargeService({ db });
  const adminService = createAdminService({ db, config, pointsService, authService });
  const callChat = createChatClient(aiFetch);
  const processService = createProcessService({ db, aiSettings, callChat, pointsService, logger });
  app.locals.waitForJobs = () => processService.waitForIdle();
  app.locals.sensitiveValues = sensitiveValues;
  const authMiddleware = createSessionAuth(authService);

  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', createAuthRoutes({ authService, config, now: () => now().getTime() }));
  app.use('/api/me', authMiddleware, (req, res) => {
    const user = authService.getUser(Number(req.user.id));
    res.json({ user, aiConfigured: aiSettings.isConfigured() });
  });
  app.use('/api/points', authMiddleware, createPointsRoutes({ pointsService }));
  app.use('/api/recharge', authMiddleware, createRechargeRoutes({ rechargeService, config }));
  app.use('/api/process', authMiddleware, createProcessRoutes({ processService }));
  app.use('/api/admin/ai-settings', authMiddleware, requireAdmin, createAiSettingsRoutes({ aiSettings, callChat, listModels: createModelLister(aiFetch) }));
  app.use('/api/admin', authMiddleware, requireAdmin, createAdminRoutes({ adminService }));
  app.use('/api', (req, res, next) => next(notFound()));
  app.use(createErrorMiddleware({ logger, sensitiveValues }));

  return app;
}
