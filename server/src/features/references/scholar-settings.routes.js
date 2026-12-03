import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';

const TEST_QUERY = 'digital economy';

export function createScholarSettingsRoutes({ scholarSettings, searchWorks }) {
  const router = Router();
  const adminId = (req) => Number(req.user.sub);

  router.get('/', (req, res) => res.json({ settings: scholarSettings.getPublicSettings() }));
  router.put('/', (req, res) => res.json({ settings: scholarSettings.save({ input: req.body, adminId: adminId(req) }) }));
  router.delete('/', (req, res) => res.json({ settings: scholarSettings.clear({ adminId: adminId(req) }) }));

  // 用表单里的 Key（留空则用已保存的或免 Key 模式）检索一次，不保存。
  router.post('/test', asyncHandler(async (req, res) => {
    const startedAt = Date.now();
    const works = await searchWorks({ query: TEST_QUERY, apiKey: scholarSettings.resolveCandidateKey(req.body), perPage: 1 });
    res.json({ ok: true, latencyMs: Date.now() - startedAt, sample: works[0]?.title || '' });
  }));

  return router;
}
