export const CHARS_PER_POINT = 1000;

/** 每 1000 字 1 积分，不足 1000 字按 1000 字计。 */
export function pointsForChars(chars) {
  return Math.ceil(chars / CHARS_PER_POINT);
}
