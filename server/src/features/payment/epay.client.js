import crypto from 'node:crypto';
import { badGateway, badRequest } from '../../shared/errors.js';

export const EPAY_SIGN_TYPE = 'MD5';
export const EPAY_SUCCESS_STATUS = 'TRADE_SUCCESS';
const EPAY_TIMEOUT_MS = 15_000;
const MD5_HEX_PATTERN = /^[a-f0-9]{32}$/i;
const CENTS_PER_YUAN = 100;

export const METHOD_TO_EPAY_TYPE = Object.freeze({
  alipay: 'alipay',
  wechat: 'wxpay'
});

export const EPAY_TYPE_TO_METHOD = Object.freeze({
  alipay: 'alipay',
  wxpay: 'wechat',
  wechat: 'wechat'
});

export function formatYuan(amountCents) {
  return (Number(amountCents) / CENTS_PER_YUAN).toFixed(2);
}

export function parseYuanToCents(money) {
  const raw = String(money ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [yuan, fraction = ''] = raw.split('.');
  const cents = Number(yuan) * CENTS_PER_YUAN + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function signEpayParams(params, key) {
  const payload = Object.keys(params)
    .filter((name) => name !== 'sign' && name !== 'sign_type')
    .filter((name) => params[name] !== undefined && params[name] !== null && String(params[name]) !== '')
    .sort()
    .map((name) => `${name}=${params[name]}`)
    .join('&');
  return crypto.createHash('md5').update(`${payload}${key}`, 'utf8').digest('hex');
}

export function verifyEpaySignature(params, key) {
  const actual = String(params?.sign || '').trim().toLowerCase();
  if (!key || !MD5_HEX_PATTERN.test(actual)) return false;
  const expected = signEpayParams(params, key);
  return crypto.timingSafeEqual(Buffer.from(actual, 'utf8'), Buffer.from(expected, 'utf8'));
}

export function buildEpaySubmitUrl({ settings, order, paymentMethod, publicBaseUrl }) {
  const type = METHOD_TO_EPAY_TYPE[paymentMethod];
  if (!type) throw badRequest('不支持的支付方式', 'PAYMENT_METHOD_INVALID');
  const base = publicBaseUrl.replace(/\/+$/, '');
  const params = {
    pid: settings.pid,
    type,
    out_trade_no: order.orderNo,
    notify_url: `${base}/api/payments/epay/notify`,
    return_url: `${base}/api/payments/epay/return`,
    name: `智写无忧 ${order.packageName}（${order.points}积分）`,
    money: formatYuan(order.amountCents)
  };
  const signed = { ...params, sign: signEpayParams(params, settings.key), sign_type: EPAY_SIGN_TYPE };
  const query = new URLSearchParams(signed).toString();
  return `${settings.gatewayUrl}/submit.php?${query}`;
}

export function createEpayClient(fetchImpl = fetch) {
  return {
    async testConnection(settings) {
      const startedAt = Date.now();
      const data = await requestEpayApi(fetchImpl, settings, { act: 'query' });
      if (Number(data.code) !== 1) {
        throw badGateway(`支付网关返回错误：${data.msg || '商户验证失败'}`, 'PAYMENT_GATEWAY_ERROR');
      }
      if (data.active !== undefined && Number(data.active) !== 1) {
        throw badGateway('商户当前未激活或已被封禁，请检查易支付后台状态', 'PAYMENT_MERCHANT_INACTIVE');
      }
      return {
        ok: true,
        pid: String(data.pid ?? settings.pid),
        balance: data.money !== undefined ? String(data.money) : null,
        latencyMs: Date.now() - startedAt
      };
    },

    async queryOrder({ settings, orderNo }) {
      const data = await requestEpayApi(fetchImpl, settings, { act: 'order', out_trade_no: orderNo });
      if (Number(data.code) !== 1) {
        return { paid: false, exists: false, message: String(data.msg || '未查询到支付记录') };
      }
      if (Number(data.status) !== 1) {
        return { paid: false, exists: true, message: '订单尚未支付' };
      }
      const amountCents = parseYuanToCents(data.money);
      return {
        paid: true,
        exists: true,
        amountCents,
        tradeNo: String(data.trade_no || '').trim(),
        paymentMethod: EPAY_TYPE_TO_METHOD[String(data.type || '').toLowerCase()] || 'unknown'
      };
    }
  };
}

async function requestEpayApi(fetchImpl, settings, query) {
  const search = new URLSearchParams({ pid: settings.pid, key: settings.key, ...query });
  const url = `${settings.gatewayUrl}/api.php?${search.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EPAY_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { method: 'GET', signal: controller.signal });
    const text = await response.text();
    if (!response.ok) {
      throw badGateway(`支付网关 HTTP ${response.status}`, 'PAYMENT_GATEWAY_ERROR');
    }
    return parseJson(text);
  } catch (error) {
    if (error.name === 'AppError') throw error;
    if (error.name === 'AbortError') {
      throw badGateway('连接支付网关超时，请检查网关地址和网络', 'PAYMENT_GATEWAY_TIMEOUT');
    }
    throw badGateway(`无法连接支付网关：${error.message}`, 'PAYMENT_GATEWAY_ERROR');
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text) {
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
    return parsed;
  } catch {
    throw badGateway('支付网关返回了无效的 JSON 响应', 'PAYMENT_GATEWAY_INVALID_RESPONSE');
  }
}
