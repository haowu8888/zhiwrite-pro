import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const HASH_SCHEME = 'scrypt';
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const SCRYPT_COST = Object.freeze({ N: 16384, r: 8, p: 1 });

export async function hashPassword(password) {
  const salt = randomBytes(SALT_BYTES);
  const key = await scryptAsync(password, salt, KEY_BYTES, SCRYPT_COST);
  return [HASH_SCHEME, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, storedHash) {
  const [scheme, saltText, keyText] = String(storedHash || '').split('$');
  if (scheme !== HASH_SCHEME || !saltText || !keyText) return false;
  const expected = Buffer.from(keyText, 'base64');
  const actual = await scryptAsync(password, Buffer.from(saltText, 'base64'), expected.length, SCRYPT_COST);
  return timingSafeEqual(actual, expected);
}
