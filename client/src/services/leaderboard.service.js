import api from "./api";

/**
 * The reputation board (P2-02).
 *
 * The server answers from a snapshot it rebuilds every few minutes and reports
 * `cached` / `generatedAt` with every response, so the UI can say how fresh the
 * numbers are instead of implying they are live.
 */
const leaderboardService = {
  async getLeaderboard({ page = 1, limit = 20 } = {}) {
    const res = await api.get("/leaderboard", { params: { page, limit } });
    return res.data;
  },

  /** ADMIN only — drops the snapshot and rebuilds immediately. */
  async refresh() {
    const res = await api.post("/leaderboard/refresh");
    return res.data;
  },
};

export default leaderboardService;
