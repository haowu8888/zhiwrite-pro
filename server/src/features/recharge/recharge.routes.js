import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';

export function createRechargeRoutes({ rechargeService }) {
  const router = Router();
  const userId = (req) => Number(req.user.sub);

  router.get('/packages', (req, res) => {
    res.json({
      packages: rechargeService.listPackages(),
      payment: rechargeService.getClientConfig()
    });
  });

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
