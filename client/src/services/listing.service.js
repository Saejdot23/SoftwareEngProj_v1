import api from "./api";

const listingService = {
  async getListings({ page = 1, limit = 20, tag, q, mine, mode, sort } = {}) {
    const res = await api.get("/listings", {
      params: {
        page,
        limit,
        ...(tag ? { tag } : {}),
        ...(q ? { q } : {}),
        ...(mine ? { mine: "true" } : {}),
        ...(mode ? { mode } : {}),
        ...(sort ? { sort } : {}),
      },
    });
    return res.data;
  },

  /**
   * Tag-overlap recommendations (P2-01).
   *
   * The response carries `basis`: `overlap` when it is a real ranked match, and
   * `recent` with a `reason` when it fell back — either because the caller has no
   * want-list or because nobody teaches what they want yet. The UI has to say
   * which, or a fallback looks like a bad recommendation.
   */
  async getRecommended({ page = 1, limit = 20 } = {}) {
    const res = await api.get("/listings/recommended", { params: { page, limit } });
    return res.data;
  },

  async getListing(listingId) {
    const res = await api.get(`/listings/${listingId}`);
    return res.data;
  },

  async createListing(payload) {
    const res = await api.post("/listings", payload);
    return res.data;
  },

  async updateListing(listingId, payload) {
    const res = await api.patch(`/listings/${listingId}`, payload);
    return res.data;
  },

  async deleteListing(listingId) {
    const res = await api.delete(`/listings/${listingId}`);
    return res.data;
  },
};

export default listingService;
