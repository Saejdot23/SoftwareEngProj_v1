import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";
import { POINTS } from "../config/points.js";
import { clearSnapshot, getLeaderboard } from "../services/leaderboard.service.js";
import { registerUser, registerAdmin, auth, clearData, completeSession } from "./helpers.js";

/**
 * P2-02 — leaderboard aggregation, ranking, and the cached snapshot.
 *
 * The two decisions under test are recorded in ADR-005: only accounts with a
 * completed session are eligible (otherwise the seed grant puts untouched new
 * accounts above active learners), and the unique-mentee bonus is surfaced
 * explicitly so a rank can be explained rather than merely produced.
 */

const SEED = POINTS.SIGNUP_SEED_GRANT;
const AWARD = POINTS.TEACH_AWARD;
const COST = POINTS.LEARN_COST;
const BONUS = POINTS.UNIQUE_LEARNER_BONUS;

beforeAll(async () => {
  await connectDB();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

const board = (user, query = {}) =>
  request(app).get("/api/v1/leaderboard").set(auth(user.token)).query(query);

describe("Ranking (P2-02)", () => {
  it("should return rank, points, sessions taught and taken, and unique mentees", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "python" });
    clearSnapshot();

    const { status, body } = await board(teacher);

    expect(status).toBe(200);
    const top = body.rows[0];

    expect(top.rank).toBe(1);
    expect(top.id).toBe(teacher.id);
    expect(top.points).toBe(SEED + AWARD + BONUS);
    expect(top.sessionsTaught).toBe(1);
    expect(top.sessionsTaken).toBe(0);
    expect(top.uniqueMentees).toBe(1);
  });

  it("should order by points, so the teacher outranks the learner", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(teacher);

    expect(body.rows.map((r) => r.id)).toEqual([teacher.id, learner.id]);
    expect(body.rows[0].points).toBeGreaterThan(body.rows[1].points);
    expect(body.rows[1].points).toBe(SEED - COST);
  });

  it("should make the unique-mentee bonus visible in the row that earned it", async () => {
    const teacher = await registerUser();
    const learnerA = await registerUser();
    const learnerB = await registerUser();

    await completeSession({ teacher, learner: learnerA });
    await completeSession({ teacher, learner: learnerB });
    clearSnapshot();

    const { body } = await board(teacher);
    const top = body.rows.find((r) => r.id === teacher.id);

    // Two distinct learners, so two bonuses — inside `points`, and also reported
    // on its own so the rank is explainable (the Phase 2 exit criterion).
    expect(top.uniqueMentees).toBe(2);
    expect(top.bonusPoints).toBe(2 * BONUS);
    expect(top.points).toBe(SEED + 2 * AWARD + 2 * BONUS);
  });

  it("should break a points tie on unique mentees", async () => {
    const wide = await registerUser();
    const narrow = await registerUser();
    const learners = [await registerUser(), await registerUser()];

    // `wide` reaches two distinct learners; `narrow` teaches one of them twice.
    await completeSession({ teacher: wide, learner: learners[0], skill: "a" });
    await completeSession({ teacher: wide, learner: learners[1], skill: "b" });
    await completeSession({ teacher: narrow, learner: learners[0], skill: "c" });
    await completeSession({ teacher: narrow, learner: learners[0], skill: "d" });

    // Force the tie, so the tie-break is what is being measured and not the points.
    await User.updateMany({ _id: { $in: [wide.id, narrow.id] } }, { $set: { pointsBalance: 100 } });
    clearSnapshot();

    const { body } = await board(wide);
    const ranked = body.rows.filter((r) => r.points === 100).map((r) => r.id);

    expect(ranked[0]).toBe(wide.id);
    expect(ranked[1]).toBe(narrow.id);
  });

  it("should give tied rows the same rank and then skip", async () => {
    const a = await registerUser();
    const b = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher: a, learner, skill: "one" });
    await completeSession({ teacher: b, learner, skill: "two" });
    clearSnapshot();

    const { body } = await board(a);
    const ranks = body.rows.map((r) => r.rank);

    // Two identical mentors share 1st; the learner lands at 3rd, not 2nd.
    expect(ranks).toEqual([1, 1, 3]);
  });
});

describe("Eligibility (P2-02, ADR-005)", () => {
  it("should exclude an account that has never completed a session", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const bystander = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(teacher);

    // The signup grant alone would otherwise put an untouched account above a
    // student who has only learned — a board of seed grants is not a reputation.
    expect(body.rows.map((r) => r.id)).not.toContain(bystander.id);
    expect(body.totalRanked).toBe(2);
  });

  it("should include a learner-only participant, ranked below active mentors", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(learner);
    const row = body.rows.find((r) => r.id === learner.id);

    expect(row).toBeDefined();
    expect(row.sessionsTaken).toBe(1);
    expect(row.rank).toBe(2);
  });

  it("should tell an ineligible caller why they are not on the board", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const bystander = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(bystander);

    expect(body.you.ranked).toBe(false);
    expect(body.you.rank).toBeNull();
    expect(body.you.reason).toMatch(/Complete a session/i);
  });

  it("should not reveal an ineligible account by paging past the visible rows", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await registerUser();
    await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(teacher, { page: 2, limit: 1 });

    expect(body.rows).toHaveLength(1);
    expect(body.rows[0].id).toBe(learner.id);
    expect(body.snapshotRows).toBe(2);
  });
});

describe("Own standing (P2-02)", () => {
  it("should include the caller's own row alongside the page", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(learner);

    expect(body.you.id).toBe(learner.id);
    expect(body.you.rank).toBe(2);
    expect(body.you.ranked).toBe(true);
    expect(body.you.approximate).toBe(false);
  });

  it("should resolve the caller's rank even when they are outside the requested page", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    // Page 1 with limit 1 shows only the teacher.
    const { body } = await board(learner, { page: 1, limit: 1 });

    expect(body.rows.map((r) => r.id)).toEqual([teacher.id]);
    expect(body.you.id).toBe(learner.id);
    expect(body.you.rank).toBe(2);
  });
});

describe("Snapshot caching (P2-02)", () => {
  it("should serve a cached snapshot on the second read", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const first = await board(teacher);
    const second = await board(teacher);

    expect(first.body.cached).toBe(false);
    expect(second.body.cached).toBe(true);
    expect(second.body.generatedAt).toBe(first.body.generatedAt);
  });

  it("should state when the snapshot was built and when it next refreshes", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(teacher);

    // A stale number that admits its age is fine; one pretending to be live is not.
    expect(new Date(body.nextRefreshAt).getTime()).toBeGreaterThan(
      new Date(body.generatedAt).getTime()
    );
  });

  it("should not reflect a new completion until the snapshot expires or is dropped", async () => {
    const teacher = await registerUser();
    const learnerA = await registerUser();
    const learnerB = await registerUser();

    await completeSession({ teacher, learner: learnerA });
    clearSnapshot();

    const before = await board(teacher);
    expect(before.body.rows.find((r) => r.id === teacher.id).uniqueMentees).toBe(1);

    await completeSession({ teacher, learner: learnerB });

    // Deliberate staleness, bounded by LEADERBOARD_CACHE_MS and reported as cached.
    const stale = await board(teacher);
    expect(stale.body.cached).toBe(true);
    expect(stale.body.rows.find((r) => r.id === teacher.id).uniqueMentees).toBe(1);

    clearSnapshot();
    const fresh = await board(teacher);
    expect(fresh.body.rows.find((r) => r.id === teacher.id).uniqueMentees).toBe(2);
  });

  it("should rebuild when the TTL has elapsed", async () => {
    const original = process.env.LEADERBOARD_CACHE_MS;
    process.env.LEADERBOARD_CACHE_MS = "0";

    try {
      const teacher = await registerUser();
      const learner = await registerUser();
      await completeSession({ teacher, learner });
      clearSnapshot();

      const first = await getLeaderboard({ userId: teacher.id });
      const second = await getLeaderboard({ userId: teacher.id });

      expect(first.cached).toBe(false);
      expect(second.cached).toBe(false);
    } finally {
      if (original === undefined) delete process.env.LEADERBOARD_CACHE_MS;
      else process.env.LEADERBOARD_CACHE_MS = original;
    }
  });

  it("should let an admin force a rebuild, and refuse everyone else", async () => {
    const admin = await registerAdmin();
    const student = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher: student, learner });
    clearSnapshot();
    await board(admin);

    const refused = await request(app)
      .post("/api/v1/leaderboard/refresh")
      .set(auth(student.token));
    expect(refused.status).toBe(403);

    const allowed = await request(app)
      .post("/api/v1/leaderboard/refresh")
      .set(auth(admin.token));
    expect(allowed.status).toBe(200);
    expect(allowed.body.cached).toBe(false);
  });
});

describe("Leaderboard access and shape (P2-02)", () => {
  it("should require authentication", async () => {
    const res = await request(app).get("/api/v1/leaderboard");
    expect(res.status).toBe(401);
  });

  it("should never expose an email on the board", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(teacher);
    const serialised = JSON.stringify(body);

    expect(serialised).not.toContain("@university.edu");
    for (const row of body.rows) {
      expect(row.email).toBeUndefined();
    }
  });

  it("should document how it is ordered", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await completeSession({ teacher, learner });
    clearSnapshot();

    const { body } = await board(teacher);

    expect(body.ranking.orderedBy).toEqual([
      "points",
      "uniqueMentees",
      "sessionsTaught",
      "memberSince",
    ]);
  });

  it("should cap limit at 100", async () => {
    const student = await registerUser();
    const res = await board(student, { limit: 500 });
    expect(res.status).toBe(400);
  });
});
