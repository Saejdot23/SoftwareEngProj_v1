import api from "./api";

/** Admin surfaces: the §6 metrics (P2-04) and the points audit (P2-08). */
const adminService = {
  /** `from` / `to` are ISO dates; omit both for all-time. */
  async getMetrics({ from, to } = {}) {
    const res = await api.get("/admin/metrics", {
      params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
    });
    return res.data;
  },

  async getAudit({ page = 1, limit = 50, userId, type, minPairSessions } = {}) {
    const res = await api.get("/admin/audit", {
      params: {
        page,
        limit,
        ...(userId ? { userId } : {}),
        ...(type ? { type } : {}),
        ...(minPairSessions ? { minPairSessions } : {}),
      },
    });
    return res.data;
  },
};

export default adminService;
