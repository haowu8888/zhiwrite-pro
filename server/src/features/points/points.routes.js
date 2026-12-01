import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';

export function createPointsRoutes({ pointsService }) {
  const router = Router();

  router.get('/balance', asyncHandler(async (req, res) => {
    res.json({ pointsBalance: pointsService.getBalance(Number(req.user.sub)) });
  }));

  return router;
}
