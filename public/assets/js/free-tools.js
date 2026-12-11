const AI_CLICHES = [
  '综上所述',
  '值得注意的是',
  '显而易见',
  '不仅如此',
  '换句话说',
  '总而言之',
  '不可否认',
  '极大地推动了',
  '毫无疑问',
  '从某种意义上说'
];

function initTextCheck() {
  const input = document.getElementById('toolInputText');
  if (!input) return;
  const statChars = document.getElementById('statChars');
  const statHanzi = document.getElementById('statHanzi');
  const statStructure = document.getElementById('statStructure');
  const statPoints = document.getElementById('statPoints');
  const statCliches = document.getElementById('statClichés');
  const findings = document.getElementById('toolFindings');
  const sendBtn = document.getElementById('sendToRewriteBtn');

  const analyze = () => {
    const text = input.value || '';
    const trimmed = text.replace(/\s+/g, '');
    const hanziCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const paragraphs = text.split(/\n+/).filter((line) => line.trim()).length;
    const sentences = text.split(/[。！？!?；;\n]+/).map((s) => s.trim()).filter(Boolean);
    const longSentences = sentences.filter((s) => s.replace(/\s+/g, '').length > 60).length;
    const points = trimmed.length ? Math.max(1, Math.ceil(trimmed.length / 1000)) : 0;
    const matchedCliches = AI_CLICHES.filter((word) => text.includes(word));
    const repeatedPhrases = findRepeatedPhrases(trimmed);

    statChars.textContent = String(text.length);
    statHanzi.textContent = String(hanziCount);
    if (statStructure) statStructure.textContent = `${paragraphs} / ${sentences.length}`;
    statPoints.textContent = String(points);
    statCliches.textContent = String(matchedCliches.length);

    if (!trimmed) {
      findings.textContent = '输入文字后将在这里列出重复片段提示与常用套话提醒。';
      return;
    }

    const parts = [];
    if (matchedCliches.length) {
      parts.push(`检测到常见“AI 味”套话（${matchedCliches.length} 处）：${matchedCliches.join('、')}`);
    } else {
      parts.push('未检测到高频空泛衔接套话。');
    }
    if (longSentences) {
      parts.push(`发现超过 60 字的长句 ${longSentences} 句，建议拆分以提升可读性。`);
    }
    if (repeatedPhrases.length) {
      parts.push(`检测到文内高频重复短语：${repeatedPhrases.slice(0, 5).join('、')}`);
    }
    findings.textContent = parts.join(' ｜ ');
  };

  input.addEventListener('input', analyze);
  sendBtn?.addEventListener('click', () => {
    window.ZhiwriteTrack?.('tool_to_rewrite', '/tools/text-check');
    const text = input.value.trim();
    if (!text) {
      location.href = '/';
      return;
    }
    try {
      sessionStorage.setItem('zhiwrite_prefill_text', text);
      location.href = '/';
    } catch {
      location.href = `/?text=${encodeURIComponent(text.slice(0, 1500))}`;
    }
  });
}

function findRepeatedPhrases(compactText) {
  if (compactText.length < 16) return [];
  const counts = new Map();
  for (let i = 0; i <= compactText.length - 6; i += 1) {
    const gram = compactText.slice(i, i + 6);
    if (/^[\u4e00-\u9fff]{6}$/.test(gram)) {
      counts.set(gram, (counts.get(gram) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([gram, count]) => `${gram}(${count}次)`);
}

function initCitationTool() {
  const form = document.getElementById('citationForm');
  if (!form) return;
  const output = document.getElementById('citationOutput');
  const copyBtn = document.getElementById('copyCitationBtn');
  const fields = ['citType', 'citAuthors', 'citTitle', 'citSource', 'citYear', 'citDetail']
    .map((id) => document.getElementById(id));

  const render = () => {
    const [typeEl, authorsEl, titleEl, sourceEl, yearEl, detailEl] = fields;
    const type = typeEl?.value || 'J';
    const authors = (authorsEl?.value || '张伟, 李敏').trim();
    const title = (titleEl?.value || '生成式人工智能在学术写作中的规范应用研究').trim();
    const source = (sourceEl?.value || '现代教育技术').trim();
    const year = (yearEl?.value || '2026').trim();
    const detail = (detailEl?.value || '').trim();
    const suffix = detail ? `, ${detail}` : '';
    output.textContent = `[1] ${authors}. ${title}[${type}]. ${source}, ${year}${suffix}.`;
  };

  fields.forEach((el) => el?.addEventListener('input', render));
  fields.forEach((el) => el?.addEventListener('change', render));
  copyBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(output.textContent || '');
      copyBtn.textContent = '已复制';
      setTimeout(() => { copyBtn.textContent = '复制引用条目'; }, 1500);
    } catch {
      copyBtn.textContent = '请手动选中复制';
    }
  });
  render();
}

initTextCheck();
initCitationTool();
