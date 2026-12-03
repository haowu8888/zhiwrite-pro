import crypto from 'node:crypto';
import { badRequest } from '../../shared/errors.js';

// 去掉 0/O/1/I/L 等易混字符；16 位约 79 位熵，无法靠枚举猜中。
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 16;
const CODE_GROUP_SIZE = 4;
const CODE_HINT_LENGTH = 4;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
const CODE_SEPARATORS = /[\s-]+/g;

export function generateRedeemCode(randomInt = crypto.randomInt) {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

/** 用户输入可以带空格、横线，大小写不限；格式不对直接报错，不去库里查。 */
export function normalizeRedeemCode(raw) {
  const code = String(raw ?? '').replace(CODE_SEPARATORS, '').toUpperCase();
  if (!CODE_PATTERN.test(code)) {
    throw badRequest('兑换码格式不对，应为 16 位字母和数字，例如 ABCD-EFGH-JKMN-PQRS', 'REDEEM_CODE_FORMAT');
  }
  return code;
}

export function formatRedeemCode(code) {
  return code.match(new RegExp(`.{1,${CODE_GROUP_SIZE}}`, 'g')).join('-');
}

export function hashRedeemCode(code) {
  return crypto.createHash('sha256').update(code, 'utf8').digest('hex');
}

export function redeemCodeHint(code) {
  return code.slice(-CODE_HINT_LENGTH);
}
