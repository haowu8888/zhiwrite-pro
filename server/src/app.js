import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuthService } from './features/auth/auth.service.js';
import { createAuthRoutes } from './features/auth/auth.routes.js';
import { createPointsService } from './features/points/points.service.js';
import { createPointsRoutes } from './features/points/points.routes.js';
import { createRechargeService } from './features/recharge/recharge.service.js';
import { createPackageAdminRoutes, createRechargeRoutes } from './features/recharge/recharge.routes.js';
import { createPackageSettingsService } from './features/recharge/recharge.packages.js';
import { createEpayClient } from './features/payment/epay.client.js';
import { createPaymentSettingsService } from './features/payment/payment-settings.service.js';
import { createPaymentSettingsRoutes } from './features/payment/payment-settings.routes.js';
import { createPaymentCallbackRoutes } from './features/payment/payment.routes.js';
import { createRedeemService } from './features/redeem/redeem.service.js';
import { createRedeemSettingsService } from './features/redeem/redeem-settings.service.js';
import { createRedeemAdminRoutes, createRedeemRoutes } from './features/redeem/redeem.routes.js';
import { createAdminService } from './features/admin/admin.service.js';
import { createAdminRoutes } from './features/admin/admin.routes.js';
import { createProcessService } from './features/process/process.service.js';
import { createProcessRoutes, createRewriteModeAdminRoutes } from './features/process/process.routes.js';
import { createRewriteModesService } from './features/process/rewrite-modes.js';
import { createChatClient } from './features/process/ai.client.js';
import { createAiSettingsService } from './features/settings/ai-settings.service.js';
import { createAiSettingsRoutes } from './features/settings/settings.routes.js';
import { createModelLister } from './features/settings/ai-models.js';
import { createPaperService } from './features/papers/paper.service.js';
import { createPaperRoutes } from './features/papers/paper.routes.js';
import { createOpenAlexClient } from './features/references/openalex.client.js';
import { createReferenceFinder } from './features/references/references.service.js';
import { createScholarSettingsService } from './features/references/scholar-settings.service.js';
import { createScholarSettingsRoutes } from './features/references/scholar-settings.routes.js';
import { createPassClient } from './features/pass/pass.client.js';
import { createPassPointsService } from './features/pass/pass-points.service.js';
import { createPassAccounts } from './features/pass/pass-accounts.js';
import { createPassRoutes } from './features/pass/pass.routes.js';
import { passLinks } from './features/pass/pass.links.js';
import { asyncHandler } from './shared/http.js';
import { createErrorMiddleware, notFound } from './shared/errors.js';
import { createSessionAuth, requireAdmin } from './shared/auth.js';
import { consoleLogger, requestContext } from './shared/logger.js';
import { corsGuard, securityHeaders } from './shared/security.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, '..', '..', 'public');

export function createApp({
  db, config, aiFetch = fetch, scholarFetch = fetch, paymentFetch = fetch, passFetch = fetch,
  logger = consoleLogger, now = () => new Date()
}) {
  const app = express();
  app.set('trust proxy', config.trustProxy ?? 0);
  const services = createServices({ db, config, aiFetch, scholarFetch, paymentFetch, passFetch, logger, now });
  const sensitiveValues = () => [
    ...services.aiSettings.sensitiveValues(),
    ...services.scholarSettings.sensitiveValues(),
    ...services.paymentSettings.sensitiveValues()
  ];
  app.use(requestContext({ logger, sensitiveValues }));
  app.use(securityHeaders);
  app.use(corsGuard(config));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(publicDir));
  app.locals.waitForJobs = () => Promise.all([
    services.processService.waitForIdle(), services.paperService.waitForIdle()
  ]);
  app.locals.sensitiveValues = sensitiveValues;
  app.locals.passAccounts = services.passAccounts;

  app.get('/health', (req, res) => res.json({ ok: true }));
  mountRoutes(app, { ...services, config, now, logger });
  app.use('/api', (req, res, next) => next(notFound()));
  app.use(createErrorMiddleware({ logger, sensitiveValues }));
  return app;
}

function createServices({ db, config, aiFetch, scholarFetch, paymentFetch, passFetch, logger, now }) {
  const aiSettings = createAiSettingsService({ db });
  const rewriteModes = createRewriteModesService({ db });
  const scholarSettings = createScholarSettingsService({ db });
  const paymentSettings = createPaymentSettingsService({ db, config });
  const packageSettings = createPackageSettingsService({ db });
  const epayClient = createEpayClient(paymentFetch);
  const searchWorks = createOpenAlexClient(scholarFetch);
  const findReferences = createReferenceFinder({ db, searchWorks, scholarSettings });
  const pass = config.pass ? createPassClient({ ...config.pass, fetchImpl: passFetch }) : null;
  const pointsService = pass ? createPassPointsService({ db, pass, logger }) : createPointsService({ db });
  const authService = createAuthService({ db, pointsService, now });
  const callChat = createChatClient(aiFetch);
  return {
    aiSettings,
    rewriteModes,
    scholarSettings,
    paymentSettings,
    packageSettings,
    epayClient,
    searchWorks,
    pointsService,
    authService,
    pass,
    passAccounts: pass ? createPassAccounts({ db, pass, authService }) : null,
    callChat,
    listModels: createModelLister(aiFetch),
    rechargeService: createRechargeService({
      db, pointsService, paymentSettings, packageSettings, epayClient, logger, now
    }),
    redeemService: createRedeemService({ db, pointsService, now }),
    redeemSettings: createRedeemSettingsService({ db }),
    adminService: createAdminService({ db, config, pointsService, authService }),
    processService: createProcessService({ db, aiSettings, rewriteModes, callChat, pointsService, logger }),
    paperService: createPaperService({ db, aiSettings, callChat, pointsService, findReferences, logger })
  };
}

function mountRoutes(app, deps) {
  const { authService, config } = deps;
  const auth = createSessionAuth(authService);
  const admin = [auth, requireAdmin];
  const syncBalance = createBalanceSync(deps);
  if (deps.pass) app.use('/auth', createPassRoutes(deps));
  app.use('/api/auth', createAuthRoutes({ authService, config, now: () => deps.now().getTime() }));
  app.use('/api/payments/epay', createPaymentCallbackRoutes(deps));
  app.use('/api/me', auth, createMeHandler(deps));
  app.use('/api/points', auth, syncBalance, createPointsRoutes(deps));
  app.use('/api/recharge', auth, createRechargeRoutes(deps));
  app.use('/api/redeem', auth, createRedeemRoutes({ ...deps, now: () => deps.now().getTime() }));
  app.use('/api/process', auth, syncBalance, createProcessRoutes(deps));
  app.use('/api/papers', auth, syncBalance, createPaperRoutes(deps));
  app.use('/api/admin/ai-settings', ...admin, createAiSettingsRoutes(deps));
  app.use('/api/admin/scholar-settings', ...admin, createScholarSettingsRoutes(deps));
  app.use('/api/admin/payment-settings', ...admin, createPaymentSettingsRoutes(deps));
  app.use('/api/admin/redeem', ...admin, createRedeemAdminRoutes(deps));
  app.use('/api/admin/recharge-packages', ...admin, createPackageAdminRoutes(deps));
  app.use('/api/admin/rewrite-modes', ...admin, createRewriteModeAdminRoutes(deps));
  app.use('/api/admin', ...admin, createAdminRoutes(deps));
}

function createMeHandler({ authService, aiSettings, paymentSettings, rewriteModes, pointsService, config, logger }) {
  return asyncHandler(async (req, res) => {
    const userId = Number(req.user.id);
    if (config.pass) await refreshForDisplay({ pointsService, userId, logger });
    res.json({
      user: authService.getUser(userId),
      aiConfigured: aiSettings.isConfigured(),
      paymentConfigured: paymentSettings.isConfigured(),
      rewriteModes: rewriteModes.publicList(),
      pass: passLinks(config.pass)
    });
  });
}

// 只为显示余额：通行证暂时连不上时记日志、显示本地缓存，不影响打开页面；真正扣费仍以通行证为准。
async function refreshForDisplay({ pointsService, userId, logger }) {
  try {
    await pointsService.refreshBalance(userId);
  } catch (err) {
    logger.error?.({ event: 'pass_balance_refresh_failed', userId, code: err.code, message: err.message });
  }
}

// 接入通行证时，查余额和会扣积分的提交先同步通行证余额（用户可能刚在通行证充值）；连不上就直接报错，不开始干活。
function createBalanceSync({ pointsService, config }) {
  return asyncHandler(async (req, res, next) => {
    const needsBalance = req.method === 'POST' || req.path === '/balance';
    if (config.pass && needsBalance) await pointsService.refreshBalance(Number(req.user.id));
    next();
  });
}
