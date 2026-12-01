import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { toCsv } from '../../shared/csv.js';

export function createAdminRoutes({ adminService }) {
  const router = Router();

  router.get('/recharge-orders', (req, res) => {
    res.json(adminService.pageRechargeOrders(req.query));
  });

  router.get('/summary', (req, res) => {
    res.json({ summary: adminService.getSummary() });
  });

  router.get('/users', (req, res) => {
    res.json(adminService.pageUsers(req.query));
  });

  router.get('/point-ledger', (req, res) => {
    res.json(adminService.pagePointLedger(req.query));
  });

  router.get('/audit-logs', (req, res) => {
    res.json(adminService.pageAuditLogs(req.query));
  });

  router.get('/exports/recharge-orders.csv', (req, res) => {
    sendCsv(res, 'recharge-orders.csv', toCsv(adminService.exportRechargeOrdersCsv(req.query), [
      { key: 'orderNo' },
      { key: 'email' },
      { key: 'packageName' },
      { key: 'amountCents' },
      { key: 'points' },
      { key: 'status' },
      { key: 'createdAt' }
    ]));
  });

  router.get('/exports/users.csv', (req, res) => {
    sendCsv(res, 'users.csv', toCsv(adminService.exportUsersCsv(req.query), [
      { key: 'id' },
      { key: 'email' },
      { key: 'role' },
      { key: 'pointsBalance' },
      { key: 'createdAt' }
    ]));
  });

  router.get('/exports/point-ledger.csv', (req, res) => {
    sendCsv(res, 'point-ledger.csv', toCsv(adminService.exportPointLedgerCsv(req.query), [
      { key: 'id' },
      { key: 'email' },
      { key: 'type' },
      { key: 'points' },
      { key: 'balanceAfter' },
      { key: 'note' },
      { key: 'createdAt' }
    ]));
  });

  router.get('/recharge-orders/:id/proof', asyncHandler(async (req, res) => {
    res.sendFile(adminService.getProofPath(Number(req.params.id)));
  }));

  router.post('/recharge-orders/:id/approve', asyncHandler(async (req, res) => {
    res.json(adminService.approveOrder({
      orderId: Number(req.params.id),
      adminId: Number(req.user.sub)
    }));
  }));

  router.post('/recharge-orders/:id/reject', asyncHandler(async (req, res) => {
    res.json(adminService.rejectOrder({
      orderId: Number(req.params.id),
      adminId: Number(req.user.sub),
      reason: req.body.reason
    }));
  }));

  router.post('/users/:id/adjust-points', asyncHandler(async (req, res) => {
    res.json(adminService.adjustPoints({
      userId: Number(req.params.id),
      adminId: Number(req.user.sub),
      points: Number(req.body.points),
      reason: req.body.reason
    }));
  }));

  router.post('/users/:id/reset-password', asyncHandler(async (req, res) => {
    res.json(await adminService.resetPassword({
      userId: Number(req.params.id),
      adminId: Number(req.user.sub),
      password: req.body.password
    }));
  }));

  return router;
}

function sendCsv(res, filename, csv) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(`\ufeff${csv}`);
}
