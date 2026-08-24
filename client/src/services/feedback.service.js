import api from "./api";

/**
 * Clarity feedback (P2-05).
 *
 * The learner rates the teacher, once, after completion. There is no update call
 * because a rating cannot be changed — the §6.2 mean is only defensible if the
 * rows behind it are fixed.
 */
const feedbackService = {
  async submit(sessionId, { clarity, comment }) {
    const res = await api.post(`/sessions/${sessionId}/feedback`, {
      clarity,
      ...(comment ? { comment } : {}),
    });
    return res.data;
  },

  async getForSession(sessionId) {
    const res = await api.get(`/sessions/${sessionId}/feedback`);
    return res.data;
  },

  /** A mentor's ratings. Comments come back without the rater attached. */
  async getForMentor(userId, { page = 1, limit = 20 } = {}) {
    const res = await api.get(`/users/${userId}/feedback`, { params: { page, limit } });
    return res.data;
  },
};

export default feedbackService;
