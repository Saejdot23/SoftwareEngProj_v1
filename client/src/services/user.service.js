import axios from "axios";
import api from "./api";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api/v1";

const userService = {
  async updateMe(payload) {
    const res = await api.patch("/users/me", payload);
    return res.data;
  },

  /** The caller's own points ledger (§5.1 auditability). */
  async getPointsHistory({ page = 1, limit = 30 } = {}) {
    const res = await api.get("/users/me/points", { params: { page, limit } });
    return res.data;
  },

  async getUser(userId) {
    const res = await api.get(`/users/${userId}`);
    return res.data;
  },

  /**
   * The public share summary (P2-03).
   *
   * Deliberately on bare axios rather than the shared `api` instance: this
   * endpoint is unauthenticated, and the shared instance attaches a token and
   * would try to refresh it on a 401. A visitor with a stale token in
   * localStorage should still be able to read a public profile.
   */
  async getSummary(idOrHandle) {
    const res = await axios.get(`${API_URL}/users/${idOrHandle}/summary`);
    return res.data;
  },
};

export default userService;
