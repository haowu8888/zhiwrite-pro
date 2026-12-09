import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';

export function createProcessRoutes({ processService }) {
  const router = Router();

  router.post('/estimate', asyncHandler(async (req, res) => {
    res.json(processService.estimate({
      userId: Number(req.user.sub),
      text: req.body.text,
      versions: req.body.versions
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
    const jobs = processService.createJobs({
      userId: Number(req.user.sub),
      text: req.body.text,
      protect: req.body.protect,
      mode: req.body.mode,
      tone: req.body.tone,
      length: req.body.length,
      versions: req.body.versions
    });
    res.status(202).json({ jobs });
  }));

  router.post('/jobs/:id/refine', asyncHandler(async (req, res) => {
    const job = processService.refine({
      userId: Number(req.user.sub),
      jobId: Number(req.params.id),
      instruction: req.body.instruction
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

  // SSE：先推已生成的部分（snapshot），再逐段推 delta，结束时推最终任务（done）。
  router.get('/jobs/:id/stream', (req, res) => {
    const ids = { userId: Number(req.user.sub), jobId: Number(req.params.id) };
    let open = true;
    const send = (event, data) => {
      if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const end = (job) => {
      send('done', { job });
      open = false;
      res.end();
    };
    const { job, live } = processService.subscribe(ids, {
      onDelta: (text) => send('delta', { text }),
      onEnd: () => end(processService.getJob(ids))
    });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no'
    });
    if (!live) {
      end(job);
      return;
    }
    send('snapshot', { text: live.snapshot });
    req.on('close', () => {
      open = false;
      live.unsubscribe();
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

export function createRewriteModeAdminRoutes({ rewriteModes }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json({ modes: rewriteModes.list() });
  });

  router.put('/', (req, res) => {
    res.json({ modes: rewriteModes.save({ input: req.body, adminId: Number(req.user.sub) }) });
  });

  return router;
}
