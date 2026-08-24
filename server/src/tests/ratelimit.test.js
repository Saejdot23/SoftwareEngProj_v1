import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";

let app;

beforeAll(async () => {
  // The limiter is built when app.js loads, so the budget has to be set before
  // the import. Setting it also switches the limiter back on for this file.
  process.env.AUTH_RATE_LIMIT_MAX = "3";
  vi.resetModules();
  app = (await import("../app.js")).default;
});

afterAll(() => {
  delete process.env.AUTH_RATE_LIMIT_MAX;
});

describe("Auth rate limiter", () => {
  it("should start refusing once the window budget is spent", async () => {
    // A malformed body fails validation before any database call, so this
    // exercises the limiter without needing a connection.
    const attempt = () =>
      request(app).post("/api/v1/auth/login").send({ email: "not-an-email", password: "" });

    const statuses = [];
    for (let i = 0; i < 5; i++) {
      const res = await attempt();
      statuses.push(res.status);
    }

    // First three get through to validation, the rest are turned away.
    expect(statuses.slice(0, 3)).toEqual([400, 400, 400]);
    expect(statuses.slice(3)).toEqual([429, 429]);
  });

  it("should leave non-auth routes alone", async () => {
    // The budget above is already spent; /health must still answer.
    const res = await request(app).get("/health");
    expect(res.status).not.toBe(429);
  });
});
