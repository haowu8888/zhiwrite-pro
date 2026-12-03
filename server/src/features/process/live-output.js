/** 正在生成中的任务输出（只在内存里）：供流式接口订阅，任务结束后清除，最终结果以数据库为准。 */
export function createLiveOutputs() {
  const entries = new Map();

  return {
    start(jobId) {
      entries.set(jobId, { text: '', listeners: new Set() });
    },

    append(jobId, delta) {
      const entry = entries.get(jobId);
      if (!entry) return;
      entry.text += delta;
      entry.listeners.forEach((listener) => listener.onDelta(delta));
    },

    finish(jobId) {
      const entry = entries.get(jobId);
      if (!entry) return;
      entries.delete(jobId);
      entry.listeners.forEach((listener) => listener.onEnd());
    },

    /** 任务不在生成中时返回 null；否则返回已生成的部分和取消订阅函数。 */
    subscribe(jobId, listener) {
      const entry = entries.get(jobId);
      if (!entry) return null;
      entry.listeners.add(listener);
      return { snapshot: entry.text, unsubscribe: () => entry.listeners.delete(listener) };
    }
  };
}
