const EVENTS = Object.freeze(['snapshot', 'section', 'delta', 'section-done', 'end']);

/** 订阅论文写作的实时输出（SSE）。返回关闭函数；连接出错时回调 onError，由调用方决定改用轮询。 */
export function openPaperStream(paperId, handlers) {
  const source = new EventSource(`/api/papers/${paperId}/stream`);
  for (const name of EVENTS) {
    source.addEventListener(name, (event) => {
      if (name === 'end') source.close();
      handlers[name]?.(JSON.parse(event.data));
    });
  }
  source.onerror = () => {
    source.close();
    handlers.error?.();
  };
  return () => source.close();
}
