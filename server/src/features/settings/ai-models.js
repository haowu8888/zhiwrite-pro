import { badGateway, serviceUnavailable } from '../../shared/errors.js';
import { classifyAiStatus, toNetworkError } from '../process/ai.client.js';

const LIST_TIMEOUT_MS = 15 * 1000;
const CHAT_SUFFIX = /\/chat\/completions\/?$/;

/** 返回 ({ baseUrl, apiKey }) => 模型 ID 列表，调用 OpenAI 兼容的 GET {baseUrl}/models。 */
export function createModelLister(aiFetch) {
  return async ({ baseUrl, apiKey }) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIST_TIMEOUT_MS);
    try {
      const response = await aiFetch(modelsEndpoint(baseUrl), {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal
      });
      if (!response.ok) throw classifyAiStatus(response.status);
      return parseModelList(await response.text());
    } catch (err) {
      if (controller.signal.aborted) {
        throw serviceUnavailable('获取模型列表超时', 'AI_TIMEOUT');
      }
      throw toNetworkError(err) || err;
    } finally {
      clearTimeout(timeout);
    }
  };
}

function modelsEndpoint(baseUrl) {
  return `${baseUrl.replace(CHAT_SUFFIX, '').replace(/\/+$/, '')}/models`;
}

function parseModelList(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw unsupportedList();
  }
  if (!Array.isArray(data?.data)) throw unsupportedList();
  const ids = data.data.map((item) => item?.id).filter((id) => typeof id === 'string' && id.trim());
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

function unsupportedList() {
  return badGateway('接口没有返回 OpenAI 格式的模型列表（{ data: [{ id }] }），请手动填写模型名称', 'AI_MODELS_UNSUPPORTED');
}
