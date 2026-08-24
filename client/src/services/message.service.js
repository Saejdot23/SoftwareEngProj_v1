import api from "./api";

const messageService = {
  /**
   * One batch of a channel's history, newest batch first (P3-01).
   *
   * Pass `before` — the `nextBefore` from a previous response — to fetch the batch
   * older than that one. Cursor rather than page number: offset paging makes the
   * server walk and discard everything it skips, and an arriving message shifts
   * every offset, which is how "load older" ends up repeating a message.
   */
  async getMessages(channelId, { limit = 30, before } = {}) {
    const res = await api.get(`/channels/${channelId}/messages`, {
      params: { limit, ...(before ? { before } : {}) },
    });
    return res.data;
  },

  async sendMessage(channelId, content) {
    const res = await api.post(`/channels/${channelId}/messages`, { content });
    return res.data;
  },
};

export default messageService;
