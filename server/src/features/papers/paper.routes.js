import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';

export function createPaperRoutes({ paperService }) {
  const router = Router();
  const ids = (req) => ({ userId: Number(req.user.sub), paperId: Number(req.params.id) });

  router.get('/', (req, res) => {
    res.json({ papers: paperService.list(Number(req.user.sub)) });
  });

  router.post('/', (req, res) => {
    res.status(202).json(paperService.create({ userId: Number(req.user.sub), input: req.body }));
  });

  router.get('/:id', (req, res) => {
    res.json(paperService.get(ids(req)));
  });

  router.put('/:id/outline', (req, res) => {
    res.json(paperService.updateOutline({ ...ids(req), sections: req.body.sections }));
  });

  router.post('/:id/outline', (req, res) => {
    res.status(202).json(paperService.regenerateOutline(ids(req)));
  });

  router.post('/:id/write', (req, res) => {
    res.status(202).json(paperService.startWriting(ids(req)));
  });

  router.post('/:id/references', asyncHandler(async (req, res) => {
    res.json(await paperService.refreshReferences(ids(req)));
  }));

  router.delete('/:id/references/:referenceId', (req, res) => {
    res.json(paperService.removeReference({ ...ids(req), referenceId: Number(req.params.referenceId) }));
  });

  // SSE：snapshot（当前章节已写出的部分）→ section / delta / section-done → end。
  router.get('/:id/stream', (req, res) => {
    let open = true;
    const send = (event, data) => {
      if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const { live } = paperService.subscribe(ids(req), (event, data) => {
      send(event, data);
      if (event === 'end') {
        open = false;
        res.end();
      }
    });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no'
    });
    if (!live) {
      send('end', {});
      open = false;
      res.end();
      return;
    }
    send('snapshot', live.snapshot);
    req.on('close', () => {
      open = false;
      live.unsubscribe();
    });
  });

  router.delete('/:id', (req, res) => {
    paperService.remove(ids(req));
    res.status(204).end();
  });

  return router;
}
