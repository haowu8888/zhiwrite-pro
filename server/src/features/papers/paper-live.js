/** 论文写作中的实时输出（只在内存）：当前在写哪一章、已写出的部分，供流式接口订阅。 */
export function createPaperLive() {
  const channels = new Map();
  const emit = (channel, event, data) => channel.listeners.forEach((listener) => listener(event, data));

  return {
    open(paperId) {
      channels.set(paperId, { sectionId: null, text: '', listeners: new Set() });
    },

    beginSection(paperId, sectionId) {
      const channel = channels.get(paperId);
      if (!channel) return;
      Object.assign(channel, { sectionId, text: '' });
      emit(channel, 'section', { sectionId });
    },

    append(paperId, delta) {
      const channel = channels.get(paperId);
      if (!channel) return;
      channel.text += delta;
      emit(channel, 'delta', { sectionId: channel.sectionId, text: delta });
    },

    endSection(paperId, sectionId) {
      const channel = channels.get(paperId);
      if (channel) emit(channel, 'section-done', { sectionId });
    },

    close(paperId) {
      const channel = channels.get(paperId);
      if (!channel) return;
      channels.delete(paperId);
      emit(channel, 'end', {});
    },

    /** 论文不在写作中时返回 null。 */
    subscribe(paperId, listener) {
      const channel = channels.get(paperId);
      if (!channel) return null;
      channel.listeners.add(listener);
      return {
        snapshot: { sectionId: channel.sectionId, text: channel.text },
        unsubscribe: () => channel.listeners.delete(listener)
      };
    }
  };
}
