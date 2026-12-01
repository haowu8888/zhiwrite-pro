import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';

export function createProcessRoutes({ processService }) {
  const router = Router();

  router.post('/estimate', asyncHandler(async (req, res) => {
    res.json(processService.estimate({
      userId: Number(req.user.sub),
      text: req.body.text
    }));
  }));

  router.post('/', asyncHandler(async (req, res) => {
    res.json(await processService.process({
      userId: Number(req.user.sub),
      text: req.body.text,
      protect: req.body.protect,
      mode: req.body.mode,
      tone: req.body.tone,
      length: req.body.length
    }));
  }));

  router.post('/jobs', asyncHandler(async (req, res) => {
    const job = processService.createJob({
      userId: Number(req.user.sub),
      text: req.body.text,
      protect: req.body.protect,
      mode: req.body.mode,
      tone: req.body.tone,
      length: req.body.length
    });
    res.status(202).json({ job });
  }));

  router.get('/jobs/:id', (req, res) => {
    res.json({
      job: processService.getJob({
        userId: Number(req.user.sub),
        jobId: Number(req.params.id)
      })
    });
  });

  router.get('/history', (req, res) => {
    res.json({
      items: processService.listHistory(Number(req.user.sub), req.query)
    });
  });

  router.post('/history/:id/retry', asyncHandler(async (req, res) => {
    const job = processService.retryHistory({
      userId: Number(req.user.sub),
      jobId: Number(req.params.id)
    });
    res.status(202).json({ job });
  }));

  return router;
}
