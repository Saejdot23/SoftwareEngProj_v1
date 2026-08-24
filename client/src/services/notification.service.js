import api from "./api";

/** Session notifications (P2-07). */
const notificationService = {
  async getNotifications({ page = 1, limit = 20, unread } = {}) {
    const res = await api.get("/notifications", {
      params: { page, limit, ...(unread ? { unread: "true" } : {}) },
    });
    return res.data;
  },

  async markRead(notificationId) {
    const res = await api.patch(`/notifications/${notificationId}/read`);
    return res.data;
  },

  async markAllRead() {
    const res = await api.post("/notifications/read-all");
    return res.data;
  },
};

export default notificationService;
