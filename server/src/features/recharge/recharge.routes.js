import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { gone } from '../../shared/errors.js';
import { passLinks } from '../pass/pass.links.js';

export function createRechargeRoutes({ rechargeService, config }) {
  const router = Router();
  const userId = (req) => Number(req.user.sub);
  const pass = passLinks(config.pass);

  // 接入通行证后在线充值搬到通行证账号中心；本站只保留兑换码和历史订单
  router.get('/packages', (req, res) => {
    if (pass) {
      res.json({ packages: [], payment: { configured: false, channels: [] }, pass });
      return;
    }
    res.json({
      packages: rechargeService.listPackages(),
      payment: rechargeService.getClientConfig()
    });
  });

  if (pass) {
    router.post(['/orders', '/orders/:id/sync'], (req, res, next) => next(rechargeMoved()));
    router.get('/orders/:id/pay-url', (req, res, next) => next(rechargeMoved()));
  }

  router.post('/orders', asyncHandler(async (req, res) => {
    const result = rechargeService.createOrder({
      userId: userId(req),
      packageId: req.body.packageId,
      paymentMethod: req.body.paymentMethod
    });
    res.status(201).json(result);
  }));

  router.get('/orders', (req, res) => {
    res.json({ orders: rechargeService.listOrders(userId(req)) });
  });

  router.get('/orders/:id/pay-url', asyncHandler(async (req, res) => {
    const result = rechargeService.getPayUrl({
      userId: userId(req),
      orderId: Number(req.params.id),
      paymentMethod: req.query.paymentMethod
    });
    res.json(result);
  }));

  router.post('/orders/:id/sync', asyncHandler(async (req, res) => {
    const result = await rechargeService.syncOrder({
      userId: userId(req),
      orderId: Number(req.params.id)
    });
    res.json(result);
  }));

  return router;
}

function rechargeMoved() {
  return gone('在线充值已搬到 Haowu 通行证，请到通行证账号中心购买积分', 'RECHARGE_MOVED');
}

export function createPackageAdminRoutes({ packageSettings }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json({ packages: packageSettings.list(), customized: packageSettings.isCustomized() });
  });

  router.put('/', (req, res) => {
    const packages = packageSettings.save({ input: req.body, adminId: Number(req.user.sub) });
    res.json({ packages, customized: true });
  });

  return router;
}
