import api from "./api";

const authService = {
  async register(userData) {
    const res = await api.post("/auth/register", userData);
    if (res.data.success) {
      localStorage.setItem("accessToken", res.data.accessToken);
      localStorage.setItem("refreshToken", res.data.refreshToken);
    }
    return res.data;
  },

  async login(email, password) {
    const res = await api.post("/auth/login", { email, password });
    if (res.data.success) {
      localStorage.setItem("accessToken", res.data.accessToken);
      localStorage.setItem("refreshToken", res.data.refreshToken);
    }
    return res.data;
  },

  async logout() {
    const refreshToken = localStorage.getItem("refreshToken");
    try {
      await api.post("/auth/logout", { refreshToken });
    } catch (err) {
      console.error("Logout API request failed:", err.message);
    } finally {
      localStorage.removeItem("accessToken");
      localStorage.removeItem("refreshToken");
      window.dispatchEvent(new Event("auth-logout"));
    }
  },

  async getMe() {
    const res = await api.get("/users/me");
    return res.data;
  },
};

export default authService;
