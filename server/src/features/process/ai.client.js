import { badGateway, serviceUnavailable } from '../../shared/errors.js';
import { readChatStream } from './ai-stream.js';

const DEFAULT_TEMPERATURE = 0.5;

/**
 * 返回 (settings, messages, options) => 回复正文。settings 来自后台 AI 设置。
 * options.onDelta 存在时请求流式输出，每收到一段正文回调一次；接口不支持流式、直接返回 JSON 时按普通响应解析。
 */
export function createChatClient(aiFetch) {
  return async (settings, messages, { temperature = DEFAULT_TEMPERATURE, onDelta } = {}) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), settings.timeoutMs);
    try {
      const response = await aiFetch(chatEndpoint(settings.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey}`
        },
        body: JSON.stringify({ model: settings.model, messages, temperature, ...(onDelta ? { stream: true } : {}) }),
        signal: controller.signal
      });
      if (!response.ok) throw classifyAiStatus(response.status);
      return await readResponse(response, onDelta);
    } catch (err) {
      if (controller.signal.aborted) {
        throw serviceUnavailable('AI 请求超时', 'AI_TIMEOUT');
      }
      throw toNetworkError(err) || err;
    } finally {
      clearTimeout(timeout);
    }
  };
}

async function readResponse(response, onDelta) {
  const isStream = onDelta && response.body && response.headers?.get('content-type')?.includes('text/event-stream');
  if (!isStream) {
    const content = parseAiResponse(await response.text());
    onDelta?.(content);
    return content;
  }
  const content = await readChatStream(response.body, onDelta);
  if (!content.trim()) throw invalidAiResponse();
  return content;
}

function chatEndpoint(baseUrl) {
  return baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

// fetch 在 DNS、连接、TLS 阶段失败时抛 TypeError('fetch failed')，原因在 cause 里。
export function toNetworkError(err) {
  if (!(err instanceof TypeError) || !err.cause) return null;
  const reason = err.cause.code || err.cause.message || 'unknown';
  return badGateway(`连不上 AI 接口（${reason}），请检查接口地址是否正确、服务器能否访问该地址`, 'AI_NETWORK_ERROR');
}

export function classifyAiStatus(status) {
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
