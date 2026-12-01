import { Router } from 'express';
import { asyncHandler } from '../../shared/http.js';

const TEST_MESSAGES = Object.freeze([
  { role: 'user', content: '这是一次连接测试，请只回复“连接成功”四个字。' }
]);
const REPLY_PREVIEW_CHARS = 100;

export function createAiSettingsRoutes({ aiSettings, callChat, listModels }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json({ settings: aiSettings.getPublicSettings() });
  });

  router.put('/', (req, res) => {
    res.json({ settings: aiSettings.save({ input: req.body, adminId: Number(req.user.sub) }) });
  });

  // 用表单里尚未保存的值试调一次，不落库。
  router.post('/test', asyncHandler(async (req, res) => {
    const candidate = aiSettings.resolveCandidate(req.body);
    const startedAt = Date.now();
    const reply = await callChat(candidate, TEST_MESSAGES);
    res.json({ ok: true, latencyMs: Date.now() - startedAt, reply: reply.trim().slice(0, REPLY_PREVIEW_CHARS) });
  }));

  router.post('/models', asyncHandler(async (req, res) => {
    res.json({ models: await listModels(aiSettings.resolveConnection(req.body)) });
  }));

  return router;
}
