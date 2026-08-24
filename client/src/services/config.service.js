import api from "./api";

const configService = {
  /** Points economy constants (ADR-003), read from the server not hardcoded. */
  async getConfig() {
    const res = await api.get("/config");
    return res.data;
  },
};

export default configService;
