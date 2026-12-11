import { Router } from 'express';

const BOT_UA_PATTERN = /bot|crawl|spider|slurp|preview|headless|curl|wget|python|httpclient/i;

const WRITING_GUIDES = {
  'academic-rewrite': {
    title: '论文学术降重与书面语改写指南（保留专业术语与四字格）',
    description: '如何把口语化草稿或高重复率段落改写为规范学术书面语：避免连续13字重复、保留专业术语与成语、重组句式结构。',
    keywords: ['论文降重', '学术改写', '去AI味', '毕业论文润色'],
    sections: [
      {
        heading: '为什么单纯“换近义词”容易越改越口语？',
        body: '把“显著提升”硬改成“明显变高”会破坏学术语体，甚至改变专业术语含义。有效降重应该调整主被动语态、拆并因果从句、变换论证顺序，让整句结构重组而专业词保持原样。'
      },
      {
        heading: '智写无忧 Pro 的学术降重规则',
        body: '支持设置「保护词」（如专有名词、指标名称、模型缩写），改写时强制原样保留；支持同时生成 1-3 个版本对比差异，并可按修改指令再次精修。'
      }
    ],
    ctaLabel: '去使用学术降重工作区',
    ctaHref: '/'
  },
  'business-polish': {
    title: '商务润色与职场公文写作指南（去除“AI 味”套话）',
    description: '面向汇报材料、方案提案、邮件沟通的商务润色技巧：精简冗长连接词、突出结论与数据，一键导出 Word 文档。',
    keywords: ['商务润色', '公文写作', '去AI味润色', '文案改写'],
    sections: [
      {
        heading: '识别文本里最常见的“AI 味”特征',
        body: '高频堆砌“综上所述”“值得注意的是”“不仅如此”“极大地推动了”等空泛衔接词，会明显降低汇报与商务文档的专业度。先用免费自查工具筛出高密度套话，再按自然/简洁语气润色。'
      },
      {
        heading: '先查后改，按字数透明计费',
        body: '可以先使用免费自查工具统计字数与句式问题，再带入智写无忧工作区生成多版本对比视图并导出 Word。'
      }
    ],
    ctaLabel: '体验免费文本自查工具',
    ctaHref: '/tools/text-check'
  },
  'paper-outline': {
    title: '毕业论文与文献综述大纲写作指南（基于 OpenAlex 真实文献）',
    description: '如何从零搭建课程论文、本科毕业论文、期刊论文与文献综述大纲，并按 GB/T 7714-2015 自动排版真实参考文献。',
    keywords: ['论文大纲生成', 'GB/T 7714', 'OpenAlex 文献检索', '毕业论文写作'],
    sections: [
      {
        heading: '先搭结构、校验真实文献，再写正文',
        body: '智写无忧「写论文」模式提供免费大纲生成，大纲阶段即可检索 OpenAlex 真实学术数据库获取作者、年份、期刊与 DOI，杜绝 AI 编造虚假参考文献。'
      },
      {
        heading: '支持分段暂停与 GB/T 7714 自动编号',
        body: '可先用免费的 GB/T 7714 格式生成器整理手头文献，也可以直接在「写论文」工作区逐章生成并导出标准 Word 论文。'
      }
    ],
    ctaLabel: '打开 GB/T 7714 引用格式生成器',
    ctaHref: '/tools/citation'
  }
};

export function createSeoRoutes({ db, config }) {
  const router = Router();

  router.get('/robots.txt', (req, res) => {
    const origin = resolveOrigin(req, config);
    res.type('text/plain; charset=utf-8').send([
      'User-agent: *',
      'Allow: /',
      'Allow: /tools',
      'Allow: /tools/',
      'Allow: /guides/',
      'Disallow: /api/',
      'Disallow: /auth/',
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      ''
    ].join('\n'));
  });

  router.get('/sitemap.xml', (req, res) => {
    const origin = resolveOrigin(req, config);
    const now = new Date().toISOString();
    const paths = [
      { path: '/', priority: '1.0', changefreq: 'daily' },
      { path: '/tools', priority: '0.9', changefreq: 'weekly' },
      { path: '/tools/text-check', priority: '0.9', changefreq: 'weekly' },
      { path: '/tools/citation', priority: '0.9', changefreq: 'weekly' },
      ...Object.keys(WRITING_GUIDES).map((slug) => ({
        path: `/guides/${slug}`,
        priority: '0.85',
        changefreq: 'weekly'
      }))
    ];
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...paths.map((item) =>
        `  <url><loc>${escapeHtml(`${origin}${item.path}`)}</loc><lastmod>${now}</lastmod><changefreq>${item.changefreq}</changefreq><priority>${item.priority}</priority></url>`
      ),
      '</urlset>'
    ].join('\n');
    res.type('application/xml; charset=utf-8').send(xml);
  });

  router.get('/tools', (req, res) => {
    const origin = resolveOrigin(req, config);
    res.type('text/html; charset=utf-8').send(renderToolsIndex(origin));
  });

  router.get('/tools/text-check', (req, res) => {
    const origin = resolveOrigin(req, config);
    res.type('text/html; charset=utf-8').send(renderTextCheckTool(origin));
  });

  router.get('/tools/citation', (req, res) => {
    const origin = resolveOrigin(req, config);
    res.type('text/html; charset=utf-8').send(renderCitationTool(origin));
  });

  router.get('/guides/:slug', (req, res) => {
    const slug = String(req.params.slug || '');
    const guide = WRITING_GUIDES[slug];
    const origin = resolveOrigin(req, config);
    if (!guide) {
      res.status(404).type('text/html; charset=utf-8').send(renderNotFound(origin));
      return;
    }
    res.type('text/html; charset=utf-8').send(renderGuidePage(origin, slug, guide));
  });

  router.post('/api/analytics/event', (req, res) => {
    const ua = req.headers['user-agent'] || '';
    if (BOT_UA_PATTERN.test(ua)) {
      res.json({ ok: true, counted: false });
      return;
    }
    const event = String(req.body?.event || 'pageview').trim().slice(0, 40).replace(/[^a-zA-Z0-9_:-]/g, '') || 'pageview';
    const pagePath = String(req.body?.path || '/').trim().slice(0, 120) || '/';
    const day = new Date().toISOString().slice(0, 10);
    db.prepare(
      'INSERT INTO analytics_daily (day, event, path, count) VALUES (?, ?, ?, 1) ON CONFLICT(day, event, path) DO UPDATE SET count = count + 1'
    ).run(day, event, pagePath);
    res.json({ ok: true, counted: true });
  });

  return router;
}

function resolveOrigin(req, config) {
  if (config?.appOrigin && !config.appOrigin.includes('127.0.0.1') && !config.appOrigin.includes('localhost')) {
    return config.appOrigin;
  }
  const host = req.headers.host;
  if (host) {
    const proto = req.headers['x-forwarded-proto']?.split(',')[0]?.trim() || req.protocol || 'http';
    return `${proto}://${host}`;
  }
  return config?.appOrigin || 'http://127.0.0.1:3000';
}

function renderToolsIndex(origin) {
  const title = '免费中文写作与论文辅助工具箱 | 智写无忧 Pro';
  const description = '免登录免费使用：中文字数与 AI 套话/重复片段自查、GB/T 7714-2015 参考文献格式生成器，以及论文降重与写作指南。';
  return renderPage({
    title,
    description,
    canonical: `${origin}/tools`,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: title,
      description,
      url: `${origin}/tools`
    },
    body: `
      <section class="hero-card">
        <span class="badge">免登录 · 零积分免费用</span>
        <h1>免费中文写作与学术辅助工具箱</h1>
        <p>${escapeHtml(description)}</p>
      </section>
      <section class="grid">
        <article class="card">
          <h2>中文字数统计与重复/AI 套话自查</h2>
          <p>实时统计总字数、去空格字数、长句比例、疑似重复短语与高频“AI 味”连接词，并可一键带入工作区改写。</p>
          <a class="btn primary" href="/tools/text-check">立即免费检测</a>
        </article>
        <article class="card">
          <h2>GB/T 7714-2015 参考文献格式生成器</h2>
          <p>按国标格式自动拼接期刊论文、图书专著与学位论文引用条目，支持一键复制进 Word 论文。</p>
          <a class="btn primary" href="/tools/citation">生成国标引用</a>
        </article>
      </section>
      <section class="card">
        <h2>写作与降重专题指南</h2>
        <ul class="links">
          <li><a href="/guides/academic-rewrite">论文学术降重与书面语改写指南</a></li>
          <li><a href="/guides/business-polish">商务润色与去除“AI 味”套话指南</a></li>
          <li><a href="/guides/paper-outline">毕业论文大纲与 OpenAlex 真实文献指南</a></li>
        </ul>
      </section>`
  });
}

function renderTextCheckTool(origin) {
  const title = '免费中文字数统计与论文重复片段 / AI 套话自查工具 | 智写无忧 Pro';
  const description = '在线统计论文字数、标点与段落结构，本地检测连续重复片段与常见“AI 味”套话，保护隐私不上传服务器，支持一键送去智能改写。';
  return renderPage({
    title,
    description,
    canonical: `${origin}/tools/text-check`,
    extraScripts: ['/assets/js/free-tools.js'],
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: '中文字数统计与重复片段自查工具',
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Web',
      url: `${origin}/tools/text-check`,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'CNY' }
    },
    body: `
      <section class="hero-card">
        <a class="back" href="/tools">← 全部免费工具</a>
        <h1>中文字数统计与重复片段 / AI 套话自查</h1>
        <p>纯浏览器本地计算，不消耗积分也不保存原文。快速排查连续重复短语和高密度“AI 味”连接词。</p>
      </section>
      <section class="card tool-panel" data-tool="text-check">
        <label class="field-label" for="toolInputText">粘贴需要自查的论文段落或文案</label>
        <textarea id="toolInputText" rows="10" placeholder="把你的论文段落、开题报告或商务文案粘贴到这里，实时查看统计与自查建议…"></textarea>
        <div class="stats-grid" id="toolStats">
          <div class="stat"><span>总字符数</span><strong id="statChars">0</strong></div>
          <div class="stat"><span>中文汉字数</span><strong id="statHanzi">0</strong></div>
          <div class="stat"><span>段落 / 句子</span><strong id="statStructure">0 / 0</strong></div>
          <div class="stat"><span>预计改写积分</span><strong id="statPoints">0</strong></div>
          <div class="stat"><span>AI 味套话命中</span><strong id="statClichés">0</strong></div>
        </div>
        <div id="toolFindings" class="findings">输入文字后将在这里列出重复片段提示与常用套话提醒。</div>
        <div class="actions">
          <button id="sendToRewriteBtn" type="button" class="btn primary">带入智写无忧一键改写（新用户送 2 积分）</button>
          <a class="btn ghost" href="/guides/academic-rewrite">查看降重技巧指南</a>
        </div>
      </section>`
  });
}

function renderCitationTool(origin) {
  const title = '免费 GB/T 7714-2015 参考文献格式生成器 | 智写无忧 Pro';
  const description = '在线生成符合 GB/T 7714-2015 国家标准的期刊[J]、专著[M]、学位论文[D]参考文献条目，一键复制使用。';
  return renderPage({
    title,
    description,
    canonical: `${origin}/tools/citation`,
    extraScripts: ['/assets/js/free-tools.js'],
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'GB/T 7714-2015 参考文献格式生成器',
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Web',
      url: `${origin}/tools/citation`,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'CNY' }
    },
    body: `
      <section class="hero-card">
        <a class="back" href="/tools">← 全部免费工具</a>
        <h1>GB/T 7714-2015 参考文献格式生成器</h1>
        <p>填写作者、题名、期刊/出版社和年份，即刻生成标准国标参考文献条目。需要自动检索真实学术文献？也可在主站使用「写论文」功能。</p>
      </section>
      <section class="card tool-panel" data-tool="citation">
        <form id="citationForm" class="form-grid">
          <label>文献类型
            <select id="citType">
              <option value="J">期刊文章 [J]</option>
              <option value="M">图书专著 [M]</option>
              <option value="D">学位论文 [D]</option>
            </select>
          </label>
          <label>作者（多位用英文逗号分隔）<input id="citAuthors" placeholder="张伟, 李敏"></label>
          <label>题名<input id="citTitle" placeholder="生成式人工智能在学术写作中的规范应用研究"></label>
          <label>期刊名 / 出版单位<input id="citSource" placeholder="现代教育技术"></label>
          <label>年份<input id="citYear" placeholder="2026"></label>
          <label>卷期页码 / 出版地（选填）<input id="citDetail" placeholder="36(2): 15-22"></label>
        </form>
        <div class="result-box">
          <strong>生成结果：</strong>
          <p id="citationOutput">[1] 张伟, 李敏. 生成式人工智能在学术写作中的规范应用研究[J]. 现代教育技术, 2026, 36(2): 15-22.</p>
        </div>
        <div class="actions">
          <button id="copyCitationBtn" type="button" class="btn primary">复制引用条目</button>
          <a class="btn ghost" href="/#paper">去「写论文」自动检索 OpenAlex 真实文献 →</a>
        </div>
      </section>`
  });
}

function renderGuidePage(origin, slug, guide) {
  return renderPage({
    title: `${guide.title} | 智写无忧 Pro`,
    description: guide.description,
    canonical: `${origin}/guides/${slug}`,
    keywords: guide.keywords,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: guide.title,
      description: guide.description,
      url: `${origin}/guides/${slug}`
    },
    body: `
      <section class="hero-card">
        <a class="back" href="/tools">← 免费工具与指南</a>
        <h1>${escapeHtml(guide.title)}</h1>
        <p>${escapeHtml(guide.description)}</p>
        <div class="actions">
          <a class="btn primary" href="${escapeHtml(guide.ctaHref)}">${escapeHtml(guide.ctaLabel)}</a>
          <a class="btn ghost" href="/">进入智写无忧工作区</a>
        </div>
      </section>
      ${guide.sections.map((sec) => `
        <article class="card">
          <h2>${escapeHtml(sec.heading)}</h2>
          <p>${escapeHtml(sec.body)}</p>
        </article>`).join('')}`
  });
}

function renderNotFound(origin) {
  return renderPage({
    title: '页面不存在 | 智写无忧 Pro',
    description: '智写无忧 Pro：面向中文写作的 AI 改写、商务润色与论文写作助手。',
    canonical: origin,
    noindex: true,
    body: `
      <section class="hero-card">
        <h1>未找到该页面</h1>
        <p>你可以返回首页开始改写或写论文，或使用免费文本自查工具。</p>
        <div class="actions">
          <a class="btn primary" href="/">返回首页</a>
          <a class="btn ghost" href="/tools">免费工具箱</a>
        </div>
      </section>`
  });
}

function renderPage({ title, description, canonical, keywords = [], jsonLd, noindex = false, extraScripts = [], body }) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  ${keywords.length ? `<meta name="keywords" content="${escapeHtml(keywords.join(','))}">` : ''}
  <meta name="robots" content="${noindex ? 'noindex, nofollow' : 'index, follow'}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  ${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
  <style>
    :root{--bg:#eceef2;--card:#ffffff;--tint:#f7f8fa;--ink:#1c2230;--muted:#687085;--brand:#23395b;--brand-strong:#172742;--brand-wash:#e8edf5;--line:#dce0e7;--font-ui:"HarmonyOS Sans SC","PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif;--font-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",serif}
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;display:flex;flex-direction:column;font-family:var(--font-ui);background:var(--bg);color:var(--ink);line-height:1.7}
    .topbar{padding:18px clamp(16px,4vw,48px);display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap}
    .brand{color:var(--ink);text-decoration:none;font-family:var(--font-serif);font-size:22px;font-weight:700;letter-spacing:.02em}
    .nav{display:flex;gap:8px;flex-wrap:wrap}
    .nav a{color:var(--muted);text-decoration:none;font-size:14px;padding:6px 12px;border-radius:6px;transition:background-color 120ms,color 120ms}
    .nav a:hover{color:var(--brand);background:var(--brand-wash)}
    .wrap{flex:1;width:100%;max-width:960px;margin:0 auto;padding:8px 18px 40px;display:grid;gap:18px;align-content:start}
    .hero-card,.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:24px;box-shadow:0 1px 2px rgba(28,34,48,.05),0 12px 28px -20px rgba(28,34,48,.22)}
    .badge{display:inline-block;background:var(--brand-wash);color:var(--brand);font-size:12px;font-weight:600;padding:3px 10px;border-radius:999px;margin-bottom:8px}
    .back{color:var(--brand);text-decoration:none;font-size:14px;font-weight:600}
    .back:hover{text-decoration:underline}
    h1,h2{font-family:var(--font-serif);letter-spacing:.01em}
    h1{margin:8px 0 10px;font-size:clamp(22px,3.2vw,30px);line-height:1.3}
    h2{margin:0 0 10px;font-size:19px}
    .card p,.hero-card p{margin:0;color:var(--muted)}
    .hero-card p+p,.card p+p{margin-top:8px}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}
    .grid .card{display:flex;flex-direction:column;gap:10px}
    .grid .card .actions,.grid .card .btn{margin-top:auto;align-self:flex-start}
    .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}
    .btn{display:inline-flex;align-items:center;justify-content:center;min-height:38px;border:1px solid transparent;cursor:pointer;padding:0 16px;border-radius:6px;text-decoration:none;font-size:14px;font-weight:600;transition:background-color 120ms,border-color 120ms,color 120ms}
    .btn.primary{background:var(--brand);color:#fff}
    .btn.primary:hover{background:var(--brand-strong)}
    .btn.ghost{background:var(--card);border-color:var(--line);color:var(--ink)}
    .btn.ghost:hover{border-color:var(--brand);color:var(--brand)}
    :is(a,button,input,select,textarea):focus-visible{outline:2px solid var(--brand);outline-offset:2px}
    textarea,input,select{width:100%;padding:9px 12px;border:1px solid var(--line);border-radius:6px;font:inherit;color:var(--ink);background:var(--card);transition:border-color 120ms}
    textarea{line-height:1.8;resize:vertical}
    textarea:hover,input:hover,select:hover{border-color:#bfc7d4}
    .field-label{display:block;font-weight:600;margin-bottom:8px;font-size:14px}
    .stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:14px}
    .stat{background:var(--tint);border:1px solid var(--line);border-radius:6px;padding:10px 14px}
    .stat span{display:block;font-size:12px;color:var(--muted)}
    .stat strong{font-family:var(--font-serif);font-size:22px;font-variant-numeric:tabular-nums;color:var(--ink)}
    .findings,.result-box{margin-top:14px;padding:12px 14px;background:var(--tint);border:1px solid var(--line);border-radius:6px;font-size:14px}
    .form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
    .form-grid label{display:grid;gap:6px;font-size:13px;color:var(--muted)}
    .links{margin:0;padding-left:20px;display:grid;gap:8px}
    .links a{color:var(--brand);text-decoration:none}
    .links a:hover{text-decoration:underline}
    .site-footer{display:flex;flex-wrap:wrap;justify-content:center;gap:6px 10px;padding:14px 18px 20px;font-size:13px;color:var(--muted)}
    .site-footer a{color:var(--brand);text-decoration:none}
    .site-footer a:hover{text-decoration:underline}
  </style>
</head>
<body>
  <header class="topbar">
    <a class="brand" href="/">智写无忧 Pro</a>
    <nav class="nav" aria-label="主导航">
      <a href="/">改写 / 写论文</a>
      <a href="/tools">免费工具箱</a>
      <a href="/guides/academic-rewrite">降重指南</a>
      <a href="/guides/paper-outline">论文指南</a>
    </nav>
  </header>
  <main class="wrap">${body}</main>
  <footer class="site-footer">
    <span>智写无忧 Pro</span>
    <span aria-hidden="true">·</span>
    <a href="/">返回工作区</a>
    <span aria-hidden="true">·</span>
    <a href="/tools/text-check">字数与套话自查</a>
    <span aria-hidden="true">·</span>
    <a href="/tools/citation">国标引用生成</a>
  </footer>
  <script type="module" src="/assets/js/analytics.js"></script>
  ${extraScripts.map((src) => `<script type="module" src="${escapeHtml(src)}"></script>`).join('\n  ')}
</body>
</html>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
