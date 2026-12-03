import { badGateway } from '../../shared/errors.js';

/**
 * 读取 OpenAI 兼容的流式响应（SSE：每行 `data: {...}`，以 `data: [DONE]` 结束），
 * 每收到一段正文就回调 onDelta，返回完整正文。推理过程（reasoning_content）不计入正文。
 */
export async function readChatStream(body, onDelta) {
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      const delta = parseLine(line);
      if (delta === DONE) return text;
      if (delta) {
        text += delta;
        onDelta(delta);
      }
      newline = buffer.indexOf('\n');
    }
  }
  return text;
}

const DONE = Symbol('done');

function parseLine(line) {
  if (!line.startsWith('data:')) return '';
  const payload = line.slice('data:'.length).trim();
  if (payload === '[DONE]') return DONE;
  let data;
  try {
    data = JSON.parse(payload);
  } catch {
    throw badGateway('AI 流式返回的数据格式不正确，请重新处理', 'AI_INVALID_RESPONSE');
  }
  if (data.error) {
    throw badGateway(`AI 接口报错：${data.error.message || '未知错误'}`, 'AI_REQUEST_FAILED');
  }
  const delta = data.choices?.[0]?.delta?.content;
  return typeof delta === 'string' ? delta : '';
}
