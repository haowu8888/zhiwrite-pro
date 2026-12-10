import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { createRateLimiter } from '../auth/rate-limiter.js';

const MINUTE_MS = 60 * 1000;
const REDEEM_LIMIT = Object.freeze({ perUser: 10, perIp: 30, windowMs: 15 * MINUTE_MS });
const LIMIT_MESSAGE = '兑换尝试太频繁，请 15 分钟后再试';

export function createRedeemRoutes({ redeemService, redeemSettings, now }) {
  const router = Router();
  const userLimiter = createRateLimiter({
    limit: REDEEM_LIMIT.perUser, windowMs: REDEEM_LIMIT.windowMs, now, message: LIMIT_MESSAGE
  });
  const ipLimiter = createRateLimiter({
    limit: REDEEM_LIMIT.perIp, windowMs: REDEEM_LIMIT.windowMs, now, message: LIMIT_MESSAGE
  });

  router.get('/config', (req, res) => {
    res.json(redeemSettings.getSettings());
  });

  router.post('/', asyncHandler(async (req, res) => {
    const userId = Number(req.user.sub);
    ipLimiter.hit(req.ip);
    userLimiter.hit(String(userId));
    const result = await redeemService.redeem({ userId, code: req.body.code });
    userLimiter.reset(String(userId));
    res.json(result);
  }));

  return router;
}

export function createRedeemAdminRoutes({ redeemService, redeemSettings }) {
  const router = Router();
  const adminId = (req) => Number(req.user.sub);

  router.get('/settings', (req, res) => {
    res.json({ settings: redeemSettings.getSettings() });
  });

  router.put('/settings', (req, res) => {
    res.json({ settings: redeemSettings.save({ input: req.body, adminId: adminId(req) }) });
  });

  router.get('/codes', (req, res) => {
    res.json(redeemService.pageCodes(req.query));
  });

  // 明文兑换码只在这里返回一次，禁止任何缓存。
  router.post('/codes', (req, res) => {
    const batch = redeemService.generateBatch({
      adminId: adminId(req),
      points: req.body.points,
      count: req.body.count,
      note: req.body.note
    });
    res.set('Cache-Control', 'no-store').status(201).json(batch);
  });

  router.post('/codes/:id/disable', (req, res) => {
    res.json(redeemService.disableCode({ adminId: adminId(req), codeId: Number(req.params.id) }));
  });

  return router;
}
