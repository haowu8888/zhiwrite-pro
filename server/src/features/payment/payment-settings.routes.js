import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';

export function createPaymentSettingsRoutes({ paymentSettings, epayClient }) {
  const router = Router();
  const adminId = (req) => Number(req.user.sub);

  router.get('/', (req, res) => {
    res.json({ settings: paymentSettings.getPublicSettings() });
  });

  router.put('/', (req, res) => {
    res.json({
      settings: paymentSettings.save({ input: req.body, adminId: adminId(req) })
    });
  });

  router.delete('/', (req, res) => {
    res.json({ settings: paymentSettings.clear({ adminId: adminId(req) }) });
  });

  router.post('/test', asyncHandler(async (req, res) => {
    const candidate = paymentSettings.resolveCandidate(req.body);
    const result = await epayClient.testConnection(candidate);
    res.json(result);
  }));

  return router;
}
