const CITATION = /\[(\d+(?:\s*(?:[,，、]|[-–~])\s*\d+)*)\]/g;
const MISSING = '[待补充文献]';

function expand(inner) {
  const numbers = [];
  for (const part of inner.split(/[,，、]/)) {
    const [start, end] = part.split(/[-–~]/).map((value) => Number(value.trim()));
    if (end === undefined) numbers.push(start);
    else for (let n = start; n <= end && n - start < 50; n += 1) numbers.push(n);
  }
  return numbers;
}

// 连续编号合并成区间：[1,2,3,5] → [1-3,5]
function compress(numbers) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const groups = [];
  for (const n of sorted) {
    const last = groups.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else groups.push([n, n]);
  }
  return groups.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a},${b}` : `${a}-${b}`)).join(',');
}

/**
 * 按首次引用顺序给文献重新编号（GB/T 7714 顺序编码制），并改写正文里的 [n]。
 * 引用了列表外编号的地方改成 [待补充文献]。返回新正文和「旧编号（1 起）」的引用顺序。
 */
export function renumberCitations(contents, referenceCount) {
  const order = [];
  const newNumber = (old) => {
    if (!order.includes(old)) order.push(old);
    return order.indexOf(old) + 1;
  };
  const rewritten = contents.map((content) => String(content ?? '').replace(CITATION, (_match, inner) => {
    const valid = expand(inner).filter((n) => Number.isInteger(n) && n >= 1 && n <= referenceCount);
    return valid.length ? `[${compress(valid.map(newNumber))}]` : MISSING;
  }));
  return { contents: rewritten, order };
}
