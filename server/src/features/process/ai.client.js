import { badGateway, serviceUnavailable } from '../../shared/errors.js';

const DEFAULT_AI_TIMEOUT_MS = 300 * 1000;
const AI_TEMPERATURE = 0.5;

export function createAiClient({ config, aiFetch }) {
  return async ({ text, options }) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.aiTimeoutMs ?? DEFAULT_AI_TIMEOUT_MS);
    const endpoint = config.aiBaseUrl.endsWith('/chat/completions')
      ? config.aiBaseUrl
      : `${config.aiBaseUrl.replace(/\/+$/, '')}/chat/completions`;

    try {
      const response = await aiFetch(endpoint, buildAiRequest({
        config, text, options, signal: controller.signal
      }));
      if (!response.ok) throw classifyAiStatus(response.status);
      return parseAiResponse(await response.text());
    } catch (err) {
      if (controller.signal.aborted) {
        throw serviceUnavailable('AI 请求超时', 'AI_TIMEOUT');
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  };
}

function classifyAiStatus(status) {
  if (status === 401 || status === 403) {
    return badGateway('AI 接口认证失败，请检查 API Key', 'AI_AUTH_FAILED');
  }
  if (status === 429) {
    return serviceUnavailable('AI 接口请求过快或额度不足', 'AI_RATE_LIMITED');
  }
  if (status >= 500) {
    return serviceUnavailable('AI 上游服务异常', 'AI_UPSTREAM_ERROR');
  }
  return badGateway(`AI 接口报错 HTTP ${status}`, 'AI_REQUEST_FAILED');
}

function buildAiRequest({ config, text, options, signal }) {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.aiApiKey}`
    },
    body: JSON.stringify({
      model: config.aiModel,
      messages: [
        { role: 'system', content: buildSystemPrompt(options) },
        { role: 'user', content: text }
      ],
      temperature: AI_TEMPERATURE
    }),
    signal
  };
}

function buildSystemPrompt(options) {
  return [
    '你是一个学术降重专家。请重构文本，保持事实和技术逻辑不变。',
    `mode: ${options.mode}`,
    `tone: ${options.tone}`,
    `length: ${options.length}`,
    options.protect ? `必须原样保留这些保护词：${options.protect}` : ''
  ].filter(Boolean).join('\n');
}

function parseAiResponse(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw invalidAiResponse();
  }
  const content = data?.choices?.[0]?.message?.content;
  if (data?.error || !Array.isArray(data?.choices)
    || typeof content !== 'string' || !content.trim()) {
    throw invalidAiResponse();
  }
  return content;
}

function invalidAiResponse() {
  return badGateway('AI 返回格式不正确或内容为空，请重新处理', 'AI_INVALID_RESPONSE');
}
