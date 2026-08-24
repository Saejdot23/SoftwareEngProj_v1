import api from "./api";

const channelService = {
  async getChannels() {
    const res = await api.get("/channels");
    return res.data;
  },

  async getChannel(channelId) {
    const res = await api.get(`/channels/${channelId}`);
    return res.data;
  },
};

export default channelService;
