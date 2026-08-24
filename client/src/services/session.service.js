import api from "./api";

/** Session lifecycle — mirrors docs/STATES.md §1. */
const sessionService = {
  async getSessions({ role = "all", status, page = 1, limit = 20 } = {}) {
    const res = await api.get("/sessions", {
      params: { role, page, limit, ...(status ? { status } : {}) },
    });
    return res.data;
  },

  async getSession(sessionId) {
    const res = await api.get(`/sessions/${sessionId}`);
    return res.data;
  },

  /** Pass either `{ listingId }` or `{ teacherId, skill }`. */
  async requestSession(payload) {
    const res = await api.post("/sessions", payload);
    return res.data;
  },

  async accept(sessionId) {
    const res = await api.post(`/sessions/${sessionId}/accept`);
    return res.data;
  },

  async decline(sessionId) {
    const res = await api.post(`/sessions/${sessionId}/decline`);
    return res.data;
  },

  async cancel(sessionId) {
    const res = await api.post(`/sessions/${sessionId}/cancel`);
    return res.data;
  },

  /** Records the caller's own confirmation. Completion needs both parties. */
  async confirm(sessionId) {
    const res = await api.post(`/sessions/${sessionId}/confirm`);
    return res.data;
  },
};

export default sessionService;
