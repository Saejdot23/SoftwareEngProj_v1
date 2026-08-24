import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";
import { slugifyName, suggestHandle } from "../utils/handle.js";
import { clearSnapshot } from "../services/leaderboard.service.js";
import { registerUser, auth, clearData, completeSession, rateSession } from "./helpers.js";

/**
 * P2-03 — the shareable public profile summary.
 *
 * The acceptance criterion that matters most here is "nothing private leaks —
 * assert in test", because this is the only unauthenticated read of user data in
 * the API (ADR-007). The privacy assertions below are deliberately written against
 * the whole serialised payload as well as field by field, so a future field added
 * to the shape has to pass both.
 */

beforeAll(async () => {
  await connectDB();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

const summaryOf = (idOrHandle) => request(app).get(`/api/v1/users/${idOrHandle}/summary`);

describe("Handles (P2-03, ADR-007)", () => {
  it("should assign a handle at registration", async () => {
    const student = await registerUser({ name: "Priya Sharma" });

    expect(student.user.handle).toBe("priya-sharma");
  });

  it("should resolve collisions rather than fail a registration", async () => {
    const first = await registerUser({ name: "Priya Sharma" });
    const second = await registerUser({ name: "Priya Sharma" });

    expect(first.user.handle).toBe("priya-sharma");
    expect(second.user.handle).toBe("priya-sharma-2");
    expect(second.user.handle).not.toBe(first.user.handle);
  });

  it("should fall back to a generated handle when a name yields nothing usable", async () => {
    const student = await registerUser({ name: "이수진" });

    expect(student.user.handle).toMatch(/^student-[a-z0-9]{4}$/);
  });

  it("should strip diacritics rather than turn them into hyphens", () => {
    expect(slugifyName("José Álvarez")).toBe("jose-alvarez");
    expect(slugifyName("  Spaced   Out  ")).toBe("spaced-out");
    expect(slugifyName("!!!")).toBe("");
  });

  it("should never suggest a handle that would shadow a route", async () => {
    // A student called "Admin" must not end up owning /p/admin.
    const suggested = await suggestHandle("admin");
    expect(suggested).not.toBe("admin");
  });

  it("should let the owner change their handle", async () => {
    const student = await registerUser({ name: "Priya Sharma" });

    const res = await request(app)
      .patch("/api/v1/users/me")
      .set(auth(student.token))
      .send({ handle: "priya-teaches-python" });

    expect(res.status).toBe(200);
    expect(res.body.user.handle).toBe("priya-teaches-python");
  });

  it("should refuse a handle another student already owns", async () => {
    await registerUser({ name: "Priya Sharma" });
    const other = await registerUser({ name: "Rohan Mehta" });

    const res = await request(app)
      .patch("/api/v1/users/me")
      .set(auth(other.token))
      .send({ handle: "priya-sharma" });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already taken/i);
  });

  it("should refuse a reserved handle", async () => {
    const student = await registerUser();

    const res = await request(app)
      .patch("/api/v1/users/me")
      .set(auth(student.token))
      .send({ handle: "sessions" });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/reserved/i);
  });

  it("should reject a malformed handle", async () => {
    const student = await registerUser();

    for (const handle of ["ab", "-leading", "has space", "Uppercase!", "a".repeat(31)]) {
      const res = await request(app)
        .patch("/api/v1/users/me")
        .set(auth(student.token))
        .send({ handle });

      expect(res.status).toBe(400);
    }
  });
});

describe("Public summary (P2-03)", () => {
  it("should be readable without a token", async () => {
    const student = await registerUser({ name: "Priya Sharma" });

    const res = await summaryOf(student.user.handle);

    // A link only renders on LinkedIn if an anonymous crawler can fetch it.
    expect(res.status).toBe(200);
    expect(res.body.summary.name).toBe("Priya Sharma");
  });

  it("should resolve by user id as well as by handle", async () => {
    const student = await registerUser();

    const byId = await summaryOf(student.id);
    const byHandle = await summaryOf(student.user.handle);

    expect(byId.status).toBe(200);
    expect(byHandle.status).toBe(200);
    expect(byId.body.summary.id).toBe(byHandle.body.summary.id);
  });

  it("should carry name, branch, skills, points, sessions and rank", async () => {
    const teacher = await registerUser({
      name: "Priya Sharma",
      branch: "Computer Science",
      skillsOffered: ["python", "rust"],
    });
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "python" });
    clearSnapshot();

    const { body } = await summaryOf(teacher.user.handle);
    const summary = body.summary;

    expect(summary.name).toBe("Priya Sharma");
    expect(summary.branch).toBe("Computer Science");
    expect(summary.skillsOffered).toEqual(["python", "rust"]);
    expect(summary.points).toBeGreaterThan(0);
    expect(summary.sessionsTaught).toBe(1);
    expect(summary.sessionsTaken).toBe(0);
    expect(summary.uniqueMentees).toBe(1);
    expect(summary.rank).toBe(1);
    expect(summary.rankOf).toBe(2);
  });

  it("should include a clarity score once the mentor has been rated", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const { sessionId } = await completeSession({ teacher, learner });
    await rateSession({ sessionId, learner, clarity: 4 });

    const { body } = await summaryOf(teacher.user.handle);

    expect(body.summary.clarityScore).toBe(4);
    expect(body.summary.clarityRatings).toBe(1);
  });

  it("should report a null rank for a student with no completed sessions", async () => {
    const student = await registerUser();

    const { body } = await summaryOf(student.user.handle);

    // A profile with nothing on it is a normal thing to share; it just has no rank.
    expect(body.summary.rank).toBeNull();
    expect(body.summary.sessionsTaught).toBe(0);
  });

  it("should 404 on an unknown handle", async () => {
    const res = await summaryOf("nobody-by-that-name");

    expect(res.status).toBe(404);
    expect(res.body.message).toMatch(/No student found/i);
  });

  it("should reject an address that could not be a handle or an id", async () => {
    const res = await summaryOf("not a handle!");
    expect(res.status).toBe(400);
  });
});

describe("Nothing private leaks (P2-03)", () => {
  it("should not expose the email, password, or refresh token", async () => {
    const student = await registerUser({ name: "Priya Sharma" });

    const { body } = await summaryOf(student.user.handle);
    const serialised = JSON.stringify(body);

    expect(body.summary.email).toBeUndefined();
    expect(body.summary.password).toBeUndefined();
    expect(body.summary.refreshToken).toBeUndefined();

    expect(serialised).not.toContain(student.payload.email);
    expect(serialised).not.toContain(student.payload.password);
    expect(serialised).not.toContain("@university.edu");
  });

  it("should not expose what the student wants to learn", async () => {
    // skillsWanted is not a credential, and a share card is a credential.
    const student = await registerUser({
      skillsOffered: ["python"],
      skillsWanted: ["therapy", "remedial-maths"],
    });

    const { body } = await summaryOf(student.user.handle);
    const serialised = JSON.stringify(body);

    expect(body.summary.skillsWanted).toBeUndefined();
    expect(serialised).not.toContain("therapy");
    expect(serialised).not.toContain("remedial-maths");
  });

  it("should not expose role or university", async () => {
    const student = await registerUser({ university: "Thapar Institute" });
    await User.updateOne({ _id: student.id }, { $set: { role: "ADMIN" } });

    const { body } = await summaryOf(student.user.handle);

    expect(body.summary.role).toBeUndefined();
    expect(body.summary.university).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("ADMIN");
  });

  it("should expose exactly the agreed field list and nothing more", async () => {
    const student = await registerUser();

    const { body } = await summaryOf(student.user.handle);

    // Pinned deliberately: this is the shape an anonymous crawler receives, so a
    // new field reaching it should have to change this test on purpose.
    expect(Object.keys(body.summary).sort()).toEqual(
      [
        "avatar",
        "branch",
        "clarityRatings",
        "clarityScore",
        "handle",
        "id",
        "memberSince",
        "name",
        "points",
        "rank",
        "rankOf",
        "sessionsTaken",
        "sessionsTaught",
        "skillsOffered",
        "uniqueMentees",
        "year",
      ].sort()
    );
  });

  it("should still require a token for the signed-in profile endpoint", async () => {
    const student = await registerUser();

    // The public summary is the exception, not a new default.
    const res = await request(app).get(`/api/v1/users/${student.id}`);
    expect(res.status).toBe(401);
  });
});

describe("Open-graph tags for a shared link (P2-03)", () => {
  it("should build tags a crawler can read", async () => {
    const teacher = await registerUser({ name: "Priya Sharma", branch: "Computer Science" });
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "python" });
    clearSnapshot();

    const res = await request(app).get(`/p/${teacher.user.handle}`);

    expect(res.status).toBe(200);
    expect(res.body.openGraph.title).toBe("Priya Sharma on UniVerse");
    expect(res.body.openGraph.description).toMatch(/Computer Science/);
    expect(res.body.openGraph.description).toMatch(/taught 1 session/);
    expect(res.body.openGraph.url).toMatch(/\/p\/priya-sharma$/);

    const tags = res.body.tags.join("\n");
    expect(tags).toContain('property="og:title"');
    expect(tags).toContain('property="og:description"');
    expect(tags).toContain('name="twitter:card"');
  });

  it("should escape a name that contains markup", async () => {
    const student = await registerUser({ name: 'Priya "quote" <script>' });

    const res = await request(app).get(`/p/${student.user.handle}`);
    const tags = res.body.tags.join("\n");

    expect(tags).not.toContain("<script>");
    expect(tags).toContain("&lt;script&gt;");
    expect(tags).toContain("&quot;quote&quot;");
  });

  it("should describe a student with no sessions without inventing achievements", async () => {
    const student = await registerUser({ name: "New Student", branch: "" });

    const res = await request(app).get(`/p/${student.user.handle}`);

    expect(res.body.openGraph.description).toBe("Peer skill exchange on campus — UniVerse.");
  });

  it("should fall through for an unknown handle rather than hard-404 the page", async () => {
    // The SPA renders its own not-found state, so a stale link still lands
    // somewhere usable. Under test there is no client build, so this reaches the
    // API's 404 handler — the assertion is that it is not a crash.
    const res = await request(app).get("/p/nobody-by-that-name");

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});
