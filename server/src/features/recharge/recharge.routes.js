import { mkdirSync } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { asyncHandler } from '../../shared/http.js';
import { badRequest } from '../../shared/errors.js';

const MAX_PROOF_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_PAYMENT_METHODS = new Set(['wechat', 'alipay', 'unknown']);

export function createRechargeRoutes({ rechargeService, config }) {
  const router = Router();
  const proofDir = join(config.uploadDir, 'recharge-proofs');
  mkdirSync(proofDir, { recursive: true });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PROOF_BYTES },
    fileFilter(req, file, cb) {
      if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
        cb(badRequest('只允许上传 JPG、PNG、WEBP 图片'));
        return;
      }
      cb(null, true);
    }
  });

  router.get('/packages', (req, res) => {
    res.json({ packages: rechargeService.listPackages() });
  });

  router.post('/orders', asyncHandler(async (req, res) => {
    const order = rechargeService.createOrder({
      userId: Number(req.user.sub),
      packageId: req.body.packageId
    });
    res.status(201).json({ order });
  }));

  router.get('/orders', (req, res) => {
    res.json({ orders: rechargeService.listOrders(Number(req.user.sub)) });
  });

  router.post('/orders/:id/proof', upload.single('proof'), asyncHandler(async (req, res) => {
    res.json({ order: await uploadProof({ req, rechargeService, proofDir }) });
  }));

  return router;
}

async function uploadProof({ req, rechargeService, proofDir }) {
  if (!req.file) {
    throw badRequest('请上传付款截图');
  }
  const input = {
    userId: Number(req.user.sub),
    orderId: Number(req.params.id),
    paymentMethod: normalizePaymentMethod(req.body.paymentMethod)
  };
  rechargeService.assertProofUploadAllowed(input);
  const extension = detectImageExtension(req.file.buffer);
  if (!extension) {
    throw badRequest('付款截图文件内容不是有效图片');
  }
  const filePath = join(proofDir, `${randomUUID()}.${extension}`);
  const file = await open(filePath, 'wx');
  try {
    await file.writeFile(req.file.buffer);
    await file.close();
    return rechargeService.attachProof({ ...input, filePath });
  } catch (error) {
    await discardProofFile({ file, filePath, error });
    throw error;
  }
}

async function discardProofFile({ file, filePath, error }) {
  const failures = [];
  try {
    await file.close();
  } catch (closeError) {
    failures.push(closeError);
  }
  try {
    await unlink(filePath);
  } catch (unlinkError) {
    failures.push(unlinkError);
  }
  if (failures.length > 0) {
    throw new AggregateError([error, ...failures], '付款截图保存失败，文件清理也未完成');
  }
}

function normalizePaymentMethod(paymentMethod) {
  const method = paymentMethod || 'unknown';
  if (!ALLOWED_PAYMENT_METHODS.has(method)) {
    throw badRequest('付款方式不允许', 'PAYMENT_METHOD_INVALID');
  }
  return method;
}

function detectImageExtension(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp';
  }
  return '';
}
