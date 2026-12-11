import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDiff, renderSourceDiff } from '../../public/assets/js/diff.js';

const LONG_TEXT_REPEATS = 20000;
const REORDER_REPEATS = 500;
const EXHAUSTIVE_LENGTH = 4;

function changedText(html) {
  return [...html.matchAll(/<span class="diff-token changed">([\s\S]*?)<\/span>/g)]
    .map((match) => match[1]).join('');
}

test('Chinese replacements highlight only changed characters', () => {
  const html = renderDiff('今天下午开会。', '今天下午讨论。');
  assert.equal(changedText(html), '讨论');
  assert.match(html, /<span class="diff-token">今天下午<\/span>/);
  assert.match(html, /<span class="diff-token">。<\/span>/);
});

test('insertions and deletions keep subsequent text aligned', () => {
  assert.equal(changedText(renderDiff('a b c', 'a x b c')), 'x ');
  assert.equal(changedText(renderDiff('a x b c', 'a b c')), '');
  assert.equal(changedText(renderDiff('甲乙丙', '甲新乙丙')), '新');
  assert.equal(changedText(renderDiff('甲新乙丙', '甲乙丙')), '');
});

test('diff preserves whitespace and escapes HTML with whole Unicode characters', () => {
  assert.equal(changedText(renderDiff('甲😀乙', '甲🧠乙')), '🧠');
  const html = renderDiff('原文', '<script>\n  &');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&amp;/);
  assert.equal(renderDiff('', ''), '');
});

test('short exhaustive comparisons retain a longest common subsequence', () => {
  const inputs = sampleStrings(EXHAUSTIVE_LENGTH);
  for (const source of inputs) {
    for (const result of inputs) {
      const html = renderDiff(source, result);
      assert.equal(html.replace(/<[^>]*>/g, ''), result, `${source} -> ${result}`);
      assert.equal(changedText(html).length,
        result.length - longestCommonLength(source, result), `${source} -> ${result}`);
    }
  }
});

test('long Chinese documents and complete replacements compare without a quadratic matrix', () => {
  const text = '中文段落。'.repeat(LONG_TEXT_REPEATS);
  assert.equal(changedText(renderDiff(text, `${text}新增`)), '新增');
  const replacement = '乙'.repeat(LONG_TEXT_REPEATS);
  assert.equal(changedText(renderDiff('甲'.repeat(LONG_TEXT_REPEATS), replacement)), replacement);
});

test('large reordered sequences retain a longest common subsequence', () => {
  const source = 'abcd'.repeat(REORDER_REPEATS);
  const result = 'dcba'.repeat(REORDER_REPEATS);
  const html = renderDiff(source, result);
  assert.equal(html.replace(/<[^>]*>/g, ''), result);
  assert.equal(changedText(html).length, result.length - longestCommonLength(source, result));
});

test('source diff highlights deleted or replaced characters in source text', () => {
  const html = renderSourceDiff('今天下午开会。', '今天下午讨论。');
  assert.match(html, /<span class="diff-token removed">开会<\/span>/);
  assert.equal(html.replace(/<[^>]*>/g, ''), '今天下午开会。');
});

function sampleStrings(length) {
  if (length === 0) return [''];
  const shorter = sampleStrings(length - 1);
  return [...new Set([...shorter, ...shorter.flatMap((text) =>
    ['a', 'b', 'c'].map((character) => text + character))])];
}

function longestCommonLength(source, result) {
  let previous = Array(result.length + 1).fill(0);
  for (const character of source) {
    const current = [0];
    for (let index = 0; index < result.length; index += 1) {
      current.push(character === result[index]
        ? previous[index] + 1 : Math.max(previous[index + 1], current[index]));
    }
    previous = current;
  }
  return previous.at(-1);
}
