import { logError } from './logger.js';

const SERVER_ERROR_STATUS = 500;

export class AppError extends Error {
  constructor(message, status = 400, code = 'BAD_REQUEST') {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

export function badRequest(message, code = 'BAD_REQUEST') {
  return new AppError(message, 400, code);
}

export function unauthorized(message = '未登录') {
  return new AppError(message, 401, 'UNAUTHORIZED');
}

export function forbidden(message = '无权限', code = 'FORBIDDEN') {
  return new AppError(message, 403, code);
}

export function notFound(message = '接口不存在') {
  return new AppError(message, 404, 'NOT_FOUND');
}

export function conflict(message, code = 'CONFLICT') {
  return new AppError(message, 409, code);
}

export function gone(message, code = 'GONE') {
  return new AppError(message, 410, code);
}

export function tooManyRequests(message) {
  return new AppError(message, 429, 'TOO_MANY_REQUESTS');
}

export function payloadTooLarge(message = '上传文件过大') {
  return new AppError(message, 413, 'PAYLOAD_TOO_LARGE');
}

export function badGateway(message, code = 'BAD_GATEWAY') {
  return new AppError(message, 502, code);
}

export function serviceUnavailable(message, code = 'SERVICE_UNAVAILABLE') {
  return new AppError(message, 503, code);
}

export function createErrorMiddleware({ logger, sensitiveValues = [] }) {
  return (err, req, res, next) => {
    const normalized = normalizeError(err);
    if (normalized.status >= SERVER_ERROR_STATUS) {
      logError({
        logger,
        err,
        event: 'request_failed',
        sensitiveValues,
        context: {
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          status: normalized.status
        }
      });
    }
    if (res.headersSent) {
      next(err);
      return;
    }
    res.status(normalized.status).json({
      code: normalized.code,
      message: normalized.message,
      requestId: req.requestId
    });
  };
}

function normalizeError(err) {
  if (err instanceof AppError) {
    return err;
  }
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return payloadTooLarge();
  }
  if (err?.type === 'entity.parse.failed') {
    return badRequest('请求内容必须是有效 JSON', 'INVALID_JSON');
  }
  if (err?.type === 'entity.too.large') {
    return payloadTooLarge('请求内容过大');
  }
  return new AppError('服务器内部错误', 500, 'INTERNAL_ERROR');
}

