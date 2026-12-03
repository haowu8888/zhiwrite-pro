import express, { Router } from 'express';

const SAFE_ORDER_NO_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function createPaymentCallbackRoutes({ rechargeService }) {
  const router = Router();
  router.use(express.urlencoded({ extended: false }));

  const handleNotify = (req, res) => {
    const hasBody = req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0;
    const params = req.method === 'POST' && hasBody ? req.body : req.query;
    const result = rechargeService.handleEpayCallback(params);
    if (!result.ok) {
      res.status(400).type('text/plain').send('fail');
      return;
    }
    res.status(200).type('text/plain').send('success');
  };

  router.get('/notify', handleNotify);
  router.post('/notify', handleNotify);

  router.get('/return', (req, res) => {
    const result = rechargeService.handleEpayCallback(req.query);
    const rawOrderNo = String(req.query.out_trade_no || '').trim();
    const query = new URLSearchParams({ payment: result.ok ? 'success' : 'pending' });
    if (SAFE_ORDER_NO_PATTERN.test(rawOrderNo)) {
      query.set('orderNo', rawOrderNo);
    }
    res.redirect(302, `/?${query.toString()}`);
  });

  return router;
}
