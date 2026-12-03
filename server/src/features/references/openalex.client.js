import { badGateway, serviceUnavailable } from '../../shared/errors.js';

const WORKS_ENDPOINT = 'https://api.openalex.org/works';
const SEARCH_TIMEOUT_MS = 20 * 1000;
const SELECT_FIELDS = [
  'id', 'display_name', 'publication_year', 'authorships', 'primary_location',
  'biblio', 'doi', 'type', 'language', 'abstract_inverted_index'
].join(',');

/**
 * OpenAlex 文献检索（https://developers.openalex.org）。2026-02-13 起建议携带 API Key，
 * 不带 Key 每日额度很小，用完返回 429。只取带摘要的文献，便于正文按摘要准确引用。
 */
export function createOpenAlexClient(fetchImpl) {
  return async ({ query, apiKey, perPage }) => {
    const url = new URL(WORKS_ENDPOINT);
    url.searchParams.set('search', query);
    url.searchParams.set('filter', 'has_abstract:true');
    url.searchParams.set('per-page', String(perPage));
    url.searchParams.set('select', SELECT_FIELDS);
    if (apiKey) url.searchParams.set('api_key', apiKey);
    let response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
    } catch (err) {
      if (err.name === 'TimeoutError') throw serviceUnavailable('文献检索超时，请稍后重新检索', 'SCHOLAR_TIMEOUT');
      throw badGateway(`连不上 OpenAlex 文献库（${err.cause?.code || err.message}）`, 'SCHOLAR_NETWORK_ERROR');
    }
    if (!response.ok) throw classifyStatus(response.status, Boolean(apiKey));
    return parseWorks(await response.text());
  };
}

function classifyStatus(status, hasKey) {
  if (status === 429) {
    return serviceUnavailable(hasKey
      ? 'OpenAlex 今日检索额度已用完，请明天再试'
      : 'OpenAlex 免 Key 额度已用完，请管理员在后台「文献检索」填写免费的 OpenAlex API Key', 'SCHOLAR_RATE_LIMITED');
  }
  if (status === 401 || status === 403) return badGateway('OpenAlex API Key 无效，请检查后台「文献检索」设置', 'SCHOLAR_AUTH_FAILED');
  return badGateway(`OpenAlex 文献检索失败（HTTP ${status}）`, 'SCHOLAR_REQUEST_FAILED');
}

function parseWorks(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw badGateway('OpenAlex 返回的数据格式不正确', 'SCHOLAR_INVALID_RESPONSE');
  }
  if (!Array.isArray(data?.results)) throw badGateway('OpenAlex 返回的数据格式不正确', 'SCHOLAR_INVALID_RESPONSE');
  return data.results.map(normalizeWork).filter((work) => work.title && work.abstract);
}

function normalizeWork(work) {
  const biblio = work.biblio || {};
  const pages = [biblio.first_page, biblio.last_page].filter(Boolean).join('-');
  return {
    sourceId: String(work.id || ''),
    title: String(work.display_name || '').trim(),
    authors: (work.authorships || []).flatMap((item) => normalizeAuthor(item?.author?.display_name)),
    year: Number.isInteger(work.publication_year) ? work.publication_year : null,
    venue: work.primary_location?.source?.display_name || null,
    volume: biblio.volume || null,
    issue: biblio.issue || null,
    pages: pages || null,
    doi: work.doi ? String(work.doi).replace(/^https?:\/\/doi\.org\//i, '') : null,
    workType: work.type || null,
    language: work.language || null,
    abstract: rebuildAbstract(work.abstract_inverted_index)
  };
}

const HAN_NAME = /^[\u4e00-\u9fff·]+$/;

/**
 * OpenAlex 中文作者名常见两种问题：按西文习惯存成「名 姓」（如「建华 朱」），
 * 或多个作者挤在一个字段里（如「周英平 李梅丽，钱浩然」）。英文名原样保留。
 */
export function normalizeAuthor(raw) {
  const value = String(raw || '').trim();
  if (!value) return [];
  if (!/[\u4e00-\u9fff]/.test(value)) return [value];
  return value.split(/[，,、;；]/).map((part) => part.trim()).filter(Boolean).flatMap((part) => {
    const tokens = part.split(/\s+/);
    if (tokens.length === 2 && tokens.every((token) => HAN_NAME.test(token)) && tokens[1].length === 1) {
      return [`${tokens[1]}${tokens[0]}`];
    }
    if (tokens.length > 1 && tokens.every((token) => HAN_NAME.test(token) && token.length >= 2)) return tokens;
    return [tokens.join('')];
  });
}

// OpenAlex 的摘要以倒排索引给出：{ 词: [位置...] }，按位置还原成原文。
export function rebuildAbstract(index) {
  if (!index || typeof index !== 'object') return '';
  const words = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const position of positions) words[position] = word;
  }
  const joined = words.filter((word) => word !== undefined).join(' ');
  // 中文摘要按字词切分后带空格：去掉汉字之间、以及全角标点前后的空格，英文单词之间保留。
  return joined
    .replace(/(?<=[一-鿿])\s+(?=[一-鿿])/g, '')
    .replace(/\s*([　-〿＀-￯])\s*/g, '$1')
    .trim();
}
