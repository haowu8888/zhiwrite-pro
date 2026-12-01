import crypto from 'node:crypto';

const REDACTED = '[REDACTED]';
const SECRET_FIELD_PATTERN = /((?:["']?)(?:api[-_ ]?key|authorization|access[-_ ]?token|refresh[-_ ]?token|token|password|passwd|secret|verification[-_ ]?code|otp|验证码)(?:["']?)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi;
const AUTH_VALUE_PATTERN = /\b(Bearer|Basic)\s+[^\s,;]+/gi;
const URL_CREDENTIAL_PATTERN = /(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi;

export const consoleLogger = Object.freeze({
  info(entry) {
    console.log(JSON.stringify(entry));
  },
  error(entry) {
    console.error(JSON.stringify(entry));
  }
});

export function requestContext({ logger, sensitiveValues = [] }) {
  return (req, res, next) => {
    const startedAt = Date.now();
    req.requestId = req.headers['x-request-id'] || crypto.randomUUID();
    res.setHeader('X-Request-Id', req.requestId);

    res.on('finish', () => {
      logger.info({
        event: 'request_completed',
        requestId: redactLogText(req.requestId, sensitiveValues),
        method: req.method,
        path: redactLogText(req.path, sensitiveValues),
        status: res.statusCode,
        durationMs: Date.now() - startedAt
      });
    });
    next();
  };
}

// sensitiveValues 可以是数组，也可以是返回数组的函数（AI Key 可在后台随时修改）。
function resolveSensitiveValues(sensitiveValues) {
  return typeof sensitiveValues === 'function' ? sensitiveValues() : sensitiveValues;
}

export function redactLogText(value, sensitiveValues = []) {
  const text = resolveSensitiveValues(sensitiveValues)
    .filter((secret) => typeof secret === 'string' && secret.length > 0)
    .reduce((result, secret) => result.replaceAll(secret, REDACTED), String(value));
  return text
    .replace(AUTH_VALUE_PATTERN, `$1 ${REDACTED}`)
    .replace(SECRET_FIELD_PATTERN, `$1${REDACTED}`)
    .replace(URL_CREDENTIAL_PATTERN, `$1${REDACTED}@`);
}

export function serializeError(error, sensitiveValues = []) {
  return buildErrorDetails({ error, sensitiveValues, seenErrors: new Set() });
}

export function logError({ logger, err, event, sensitiveValues = [], context = {} }) {
  const fields = Object.fromEntries(Object.entries(context).map(([key, value]) => [
    key, typeof value === 'string' ? redactLogText(value, sensitiveValues) : value
  ]));
  logger.error({
    ...fields,
    event,
    error: serializeError(err, sensitiveValues)
  });
}

function buildErrorDetails({ error, sensitiveValues, seenErrors }) {
  if (seenErrors.has(error)) {
    return { name: 'CircularErrorReference' };
  }
  const nextSeenErrors = new Set([...seenErrors, error]);
  const details = {
    name: redactLogText(error?.name ?? typeof error, sensitiveValues),
    message: redactLogText(error?.message ?? String(error), sensitiveValues),
    stack: error?.stack ? redactLogText(error.stack, sensitiveValues) : undefined
  };
  if (error?.code !== undefined) {
    details.code = redactLogText(error.code, sensitiveValues);
  }
  if (error?.cause !== undefined) {
    details.cause = buildErrorDetails({
      error: error.cause, sensitiveValues, seenErrors: nextSeenErrors
    });
  }
  if (error instanceof AggregateError) {
    details.errors = error.errors.map((item) => buildErrorDetails({
      error: item, sensitiveValues, seenErrors: nextSeenErrors
    }));
  }
  return details;
}
