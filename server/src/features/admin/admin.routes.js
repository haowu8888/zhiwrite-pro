import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { toCsv } from '../../shared/csv.js';
import { formatZonedDateTime } from '../../shared/time.js';
import { gone } from '../../shared/errors.js';

export function createAdminRoutes({ adminService, config }) {
  if (!config?.exportTimeZone) throw new Error('缺少 config.exportTimeZone，无法导出 CSV 时间');
  const router = Router();
  // 导出给运营看，时间换成 EXPORT_TIME_ZONE 的本地时间。
  const createdAt = { key: 'createdAt', format: (value) => formatZonedDateTime(value, config.exportTimeZone) };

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
      { key: 'paymentMethod' },
      { key: 'externalTradeNo' },
      { key: 'status' },
      createdAt
    ]));
  });

  router.get('/exports/users.csv', (req, res) => {
    sendCsv(res, 'users.csv', toCsv(adminService.exportUsersCsv(req.query), [
      { key: 'id' },
      { key: 'email' },
      { key: 'role' },
      { key: 'pointsBalance' },
      createdAt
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
      createdAt
    ]));
  });

  router.post('/users/:id/adjust-points', asyncHandler(async (req, res) => {
    res.json(await adminService.adjustPoints({
      userId: Number(req.params.id),
      adminId: Number(req.user.sub),
      points: Number(req.body.points),
      reason: req.body.reason
    }));
  }));

  router.post('/users/:id/reset-password', asyncHandler(async (req, res) => {
    if (config.pass) throw gone('账号密码在 Haowu 通行证管理，请让用户在通行证登录页找回密码', 'PASS_ONLY');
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
