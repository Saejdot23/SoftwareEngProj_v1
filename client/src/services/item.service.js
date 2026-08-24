import api from "./api";

const itemService = {
  async getChannelItems(channelId, { status, page = 1, limit = 20 } = {}) {
    const res = await api.get(`/channels/${channelId}/items`, {
      params: { page, limit, ...(status ? { status } : {}) },
    });
    return res.data;
  },

  async createItem(channelId, payload) {
    const res = await api.post(`/channels/${channelId}/items`, payload);
    return res.data;
  },

  async resolveItem(itemId) {
    const res = await api.patch(`/items/${itemId}/resolve`);
    return res.data;
  },
};

export default itemService;
