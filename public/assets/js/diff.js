import { escapeHtml } from './api.js';

const DIAGONAL_STEP = 2;
const FRONTIER_PADDING = 3;

export function renderDiff(source, result) {
  return renderComparedTokens(Array.from(String(source || '')), Array.from(String(result || '')), 'diff-token changed');
}

export function renderSourceDiff(source, result) {
  return renderComparedTokens(Array.from(String(result || '')), Array.from(String(source || '')), 'diff-token removed');
}

function renderComparedTokens(baselineChars, targetChars, changedClass) {
  return compareCharacters(baselineChars, targetChars).map((span) => {
    const className = span.changed ? changedClass : 'diff-token';
    return targetChars.slice(span.start, span.end).join('').split(/(\s+)/)
      .filter(Boolean)
      .map((text) => `<span class="${className}">${escapeHtml(text)}</span>`)
      .join('');
  }).join('');
}

function compareCharacters(source, result) {
  const stack = [{ sourceStart: 0, sourceEnd: source.length,
    resultStart: 0, resultEnd: result.length }];
  const spans = [];
  while (stack.length) {
    const range = stack.pop();
    if ('changed' in range) {
      spans.push(range);
      continue;
    }
    const { prefix, suffix, middle } = trimEqualEdges(source, result, range);
    if (prefix.start < prefix.end) spans.push(prefix);
    if (suffix.start < suffix.end) stack.push(suffix);
    if (middle.resultStart === middle.resultEnd) continue;
    if (!hasCommonCharacter(source, result, middle)) {
      spans.push({ start: middle.resultStart, end: middle.resultEnd, changed: true });
      continue;
    }
    const split = findSplit(source, result, middle);
    stack.push({ ...middle, sourceStart: split.source, resultStart: split.result });
    stack.push({ ...middle, sourceEnd: split.source, resultEnd: split.result });
  }
  return spans;
}

function trimEqualEdges(source, result, range) {
  let { sourceStart, sourceEnd, resultStart, resultEnd } = range;
  while (sourceStart < sourceEnd && resultStart < resultEnd
    && source[sourceStart] === result[resultStart]) {
    sourceStart += 1;
    resultStart += 1;
  }
  while (sourceStart < sourceEnd && resultStart < resultEnd
    && source[sourceEnd - 1] === result[resultEnd - 1]) {
    sourceEnd -= 1;
    resultEnd -= 1;
  }
  return {
    prefix: { start: range.resultStart, end: resultStart, changed: false },
    suffix: { start: resultEnd, end: range.resultEnd, changed: false },
    middle: { sourceStart, sourceEnd, resultStart, resultEnd }
  };
}

function hasCommonCharacter(source, result, range) {
  const characters = new Set(source.slice(range.sourceStart, range.sourceEnd));
  for (let index = range.resultStart; index < range.resultEnd; index += 1) {
    if (characters.has(result[index])) return true;
  }
  return false;
}

// 双向 Myers 搜索只保存当前编辑距离的边界，避免分配二维比较矩阵。
function findSplit(source, result, range) {
  const sourceLength = range.sourceEnd - range.sourceStart;
  const resultLength = range.resultEnd - range.resultStart;
  const maxDistance = Math.ceil((sourceLength + resultLength) / DIAGONAL_STEP);
  const offset = maxDistance + 1;
  const frontierLength = DIAGONAL_STEP * maxDistance + FRONTIER_PADDING;
  const forward = new Int32Array(frontierLength).fill(-1);
  const backward = new Int32Array(frontierLength).fill(-1);
  forward[offset + 1] = 0;
  backward[offset + 1] = 0;
  const delta = sourceLength - resultLength;
  const odd = Math.abs(delta) % DIAGONAL_STEP === 1;
  for (let distance = 0; distance <= maxDistance; distance += 1) {
    for (const step of frontierSteps({ source, result, range, frontier: forward,
      offset, distance, reverse: false })) {
      forward[step.index] = step.x;
      const split = odd && findOverlap({ step, opposite: backward, range,
        offset, delta, distance: distance - 1, reverse: false });
      if (split) return split;
    }
    for (const step of frontierSteps({ source, result, range, frontier: backward,
      offset, distance, reverse: true })) {
      backward[step.index] = step.x;
      const split = !odd && findOverlap({ step, opposite: forward, range,
        offset, delta, distance, reverse: true });
      if (split) return split;
    }
  }
  throw new Error('Unable to align text changes');
}

function* frontierSteps({ source, result, range, frontier, offset, distance, reverse }) {
  const sourceLength = range.sourceEnd - range.sourceStart;
  const resultLength = range.resultEnd - range.resultStart;
  for (let diagonal = -distance; diagonal <= distance; diagonal += DIAGONAL_STEP) {
    const index = offset + diagonal;
    let x = frontierStart({ frontier, index, diagonal, distance });
    let y = x - diagonal;
    if (x < 0 || y < 0 || x > sourceLength || y > resultLength) continue;
    while (x < sourceLength && y < resultLength
      && charactersMatch({ source, result, range, x, y, reverse })) {
      x += 1;
      y += 1;
    }
    yield { index, diagonal, x, y };
  }
}

function frontierStart({ frontier, index, diagonal, distance }) {
  const insertion = diagonal === -distance
    || (diagonal !== distance && frontier[index - 1] < frontier[index + 1]);
  return insertion ? frontier[index + 1] : frontier[index - 1] + 1;
}

function charactersMatch({ source, result, range, x, y, reverse }) {
  const sourceIndex = reverse ? range.sourceEnd - x - 1 : range.sourceStart + x;
  const resultIndex = reverse ? range.resultEnd - y - 1 : range.resultStart + y;
  return source[sourceIndex] === result[resultIndex];
}

function findOverlap({ step, opposite, range, offset, delta, distance, reverse }) {
  const diagonal = delta - step.diagonal;
  if (Math.abs(diagonal) > distance) return null;
  const otherX = opposite[offset + diagonal];
  if (otherX < 0 || step.x + otherX < range.sourceEnd - range.sourceStart) return null;
  const x = reverse ? otherX : step.x;
  const y = reverse ? otherX - diagonal : step.y;
  return { source: range.sourceStart + x, result: range.resultStart + y };
}
