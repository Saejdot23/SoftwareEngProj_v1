import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";
import Session from "../models/Session.js";
import PointsTransaction from "../models/PointsTransaction.js";
import { POINTS, teachAwardFor } from "../config/points.js";
import { findReciprocalPairs, findBalanceMismatches } from "../services/guards.service.js";
import {
  registerUser,
  registerAdmin,
  auth,
  clearData,
  completeSession,
  balanceOf,
} from "./helpers.js";

/**
 * P2-08 — points-gaming guards and the admin audit view.
 *
 * ADR-006 records the gap Phase 1 left open: both-party confirmation, the
 * first-session-only bonus, and the bonus cap all held, but two students could
 * still run unlimited sessions against each other and collect the full base award
 * every time — netting the pair points for no additional mentorship reach.
 *
 * Two guards close it, and both are asserted here rather than assumed.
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

describe("Diminishing returns on a repeat pair (P2-08, ADR-006)", () => {
  it("should compute the decay from the number of prior sessions with that learner", () => {
    expect(teachAwardFor(0)).toBe(AWARD);
    expect(teachAwardFor(1)).toBe(Math.round(AWARD * POINTS.REPEAT_PAIR_DECAY));
    expect(teachAwardFor(2)).toBeLessThan(teachAwardFor(1));
    // Never nothing — a repeat session is worth less, not worthless.
    expect(teachAwardFor(20)).toBe(POINTS.MIN_TEACH_AWARD);
  });

  it("should pay full value for a first session with each new learner", async () => {
    const teacher = await registerUser();
    const learnerA = await registerUser();
    const learnerB = await registerUser();

    await completeSession({ teacher, learner: learnerA, skill: "a" });
    await completeSession({ teacher, learner: learnerB, skill: "b" });

    // Breadth stays strictly more profitable than repetition — the whole point.
    expect(await balanceOf(teacher.id)).toBe(SEED + 2 * AWARD + 2 * BONUS);
  });

  it("should reduce the award on each repeat with the same learner", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "one" });
    await completeSession({ teacher, learner, skill: "two" });
    await completeSession({ teacher, learner, skill: "three" });

    const awards = await PointsTransaction.find({ userId: teacher.id, type: "TEACH_AWARD" })
      .sort({ createdAt: 1 })
      .lean();

    expect(awards.map((row) => row.amount)).toEqual([
      teachAwardFor(0),
      teachAwardFor(1),
      teachAwardFor(2),
    ]);
    expect(awards[1].amount).toBeLessThan(awards[0].amount);
    expect(awards[2].amount).toBeLessThan(awards[1].amount);
  });

  it("should record the audit copy and the repeat index on the session", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "one" });
    const second = await completeSession({ teacher, learner, skill: "two" });

    const session = await Session.findById(second.sessionId).lean();

    expect(session.pairSessionIndex).toBe(2);
    expect(session.pointsAwarded).toBe(teachAwardFor(1));
    expect(session.bonusApplied).toBe(false);
  });

  it("should explain the smaller amount in the ledger note", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "one" });
    await completeSession({ teacher, learner, skill: "two" });

    const repeat = await PointsTransaction.findOne({
      userId: teacher.id,
      type: "TEACH_AWARD",
    })
      .sort({ createdAt: -1 })
      .lean();

    // A decayed award has to read as a rule, not a bug, during a §5.1 dispute.
    expect(repeat.note).toMatch(/repeat #2/i);
    expect(repeat.note).toMatch(new RegExp(`reduced from ${AWARD}`));
  });

  it("should not decay the learner's cost", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "one" });
    await completeSession({ teacher, learner, skill: "two" });

    const debits = await PointsTransaction.find({ userId: learner.id, type: "LEARN_COST" }).lean();

    // Cheapening repeat learning would reopen the loop from the other side.
    expect(debits.map((row) => row.amount)).toEqual([-COST, -COST]);
  });

  it("should make a wash trade unprofitable for the pair", async () => {
    const alice = await registerUser();
    const bob = await registerUser();

    // The exact attack ADR-006 describes: alternate directions and confirm each
    // honestly. Four sessions each way is the ceiling the rate limit allows.
    const before = (await balanceOf(alice.id)) + (await balanceOf(bob.id));

    await completeSession({ teacher: alice, learner: bob, skill: "a" });
    await completeSession({ teacher: bob, learner: alice, skill: "b" });
    await completeSession({ teacher: alice, learner: bob, skill: "c" });

    const after = (await balanceOf(alice.id)) + (await balanceOf(bob.id));
    const gainedPerSession = (after - before) / 3;

    // Still positive — the economy inflates by design (ADR-003) — but far below
    // the 2 × (AWARD − COST) a flat award would have handed them.
    expect(gainedPerSession).toBeLessThan(AWARD - COST + BONUS);
  });

  it("should treat each direction of a pair separately", async () => {
    const alice = await registerUser();
    const bob = await registerUser();

    await completeSession({ teacher: alice, learner: bob, skill: "a" });
    await completeSession({ teacher: bob, learner: alice, skill: "b" });

    // Bob teaching Alice is his first time teaching her, whatever she taught him.
    const bobAward = await PointsTransaction.findOne({
      userId: bob.id,
      type: "TEACH_AWARD",
    }).lean();

    expect(bobAward.amount).toBe(AWARD);
  });
});

describe("Per-pair rate limit (P2-08, ADR-006)", () => {
  it("should refuse a request once the pair hits the cap in the window", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const max = POINTS.PAIR_SESSION_MAX_PER_WINDOW;

    for (let i = 0; i < max; i += 1) {
      await completeSession({ teacher, learner, skill: `skill-${i}` });
    }

    const res = await request(app)
      .post("/api/v1/sessions")
      .set(auth(learner.token))
      .send({ teacherId: teacher.id, skill: "one-too-many" });

    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/limit/i);
    expect(res.body.message).toMatch(/new people/i);
  });

  it("should count both directions, so alternating who teaches does not help", async () => {
    const alice = await registerUser();
    const bob = await registerUser();

    await completeSession({ teacher: alice, learner: bob, skill: "a" });
    await completeSession({ teacher: bob, learner: alice, skill: "b" });
    await completeSession({ teacher: alice, learner: bob, skill: "c" });

    // Three sessions between the pair, whoever taught. A one-directional cap
    // would be defeated exactly here.
    const res = await request(app)
      .post("/api/v1/sessions")
      .set(auth(bob.token))
      .send({ teacherId: alice.id, skill: "d" });

    expect(res.status).toBe(429);
  });

  it("should count open requests, not only completed sessions", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const max = POINTS.PAIR_SESSION_MAX_PER_WINDOW;

    // Never accepted, never completed — queueing must not sidestep the limit.
    for (let i = 0; i < max; i += 1) {
      const res = await request(app)
        .post("/api/v1/sessions")
        .set(auth(learner.token))
        .send({ teacherId: teacher.id, skill: `pending-${i}` });
      expect(res.status).toBe(201);
    }

    const blocked = await request(app)
      .post("/api/v1/sessions")
      .set(auth(learner.token))
      .send({ teacherId: teacher.id, skill: "blocked" });

    expect(blocked.status).toBe(429);
  });

  it("should name the date a slot frees up", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    for (let i = 0; i < POINTS.PAIR_SESSION_MAX_PER_WINDOW; i += 1) {
      await completeSession({ teacher, learner, skill: `skill-${i}` });
    }

    const res = await request(app)
      .post("/api/v1/sessions")
      .set(auth(learner.token))
      .send({ teacherId: teacher.id, skill: "later" });

    // An actionable refusal, not a bare "no".
    expect(res.body.message).toMatch(/come back after \w{3} \w{3} \d{2} \d{4}/i);
  });

  it("should not count sessions older than the window", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    for (let i = 0; i < POINTS.PAIR_SESSION_MAX_PER_WINDOW; i += 1) {
      await completeSession({ teacher, learner, skill: `old-${i}` });
    }

    // Age the whole history past the rolling window.
    const longAgo = new Date(
      Date.now() - (POINTS.PAIR_SESSION_WINDOW_DAYS + 1) * 24 * 60 * 60 * 1000
    );
    await Session.updateMany({}, { $set: { requestedAt: longAgo } });

    const res = await request(app)
      .post("/api/v1/sessions")
      .set(auth(learner.token))
      .send({ teacherId: teacher.id, skill: "fresh" });

    expect(res.status).toBe(201);
  });

  it("should not limit sessions with different people", async () => {
    const learner = await registerUser();

    for (let i = 0; i < POINTS.PAIR_SESSION_MAX_PER_WINDOW + 2; i += 1) {
      const teacher = await registerUser();
      const res = await request(app)
        .post("/api/v1/sessions")
        .set(auth(learner.token))
        .send({ teacherId: teacher.id, skill: "python" });
      expect(res.status).toBe(201);
    }
  });

  it("should be disabled by configuration when the cap is zero", async () => {
    const original = process.env.PAIR_SESSION_MAX_PER_WINDOW;
    process.env.PAIR_SESSION_MAX_PER_WINDOW = "0";

    try {
      const teacher = await registerUser();
      const learner = await registerUser();

      for (let i = 0; i < 5; i += 1) {
        const res = await request(app)
          .post("/api/v1/sessions")
          .set(auth(learner.token))
          .send({ teacherId: teacher.id, skill: `skill-${i}` });
        expect(res.status).toBe(201);
      }
    } finally {
      if (original === undefined) delete process.env.PAIR_SESSION_MAX_PER_WINDOW;
      else process.env.PAIR_SESSION_MAX_PER_WINDOW = original;
    }
  });
});

describe("Bonus cap is enforced server-side (P2-08)", () => {
  it("should stop paying the bonus at the cap even across many learners", async () => {
    const original = process.env.UNIQUE_BONUS_CAP;
    process.env.UNIQUE_BONUS_CAP = String(BONUS * 2);

    try {
      const teacher = await registerUser();

      for (let i = 0; i < 4; i += 1) {
        const learner = await registerUser();
        await completeSession({ teacher, learner, skill: `skill-${i}` });
      }

      const row = await User.findById(teacher.id).lean();

      expect(row.uniqueMenteeCount).toBe(4);
      expect(row.bonusPointsEarned).toBe(BONUS * 2);
    } finally {
      if (original === undefined) delete process.env.UNIQUE_BONUS_CAP;
      else process.env.UNIQUE_BONUS_CAP = original;
    }
  });
});

describe("Wash-trade detection (P2-08)", () => {
  it("should flag a pair whose sessions alternate evenly", async () => {
    const alice = await registerUser();
    const bob = await registerUser();

    await completeSession({ teacher: alice, learner: bob, skill: "a" });
    await completeSession({ teacher: bob, learner: alice, skill: "b" });

    const pairs = await findReciprocalPairs({ minSessions: 2 });

    expect(pairs).toHaveLength(1);
    expect(pairs[0].sessionCount).toBe(2);
    expect(pairs[0].reciprocity).toBe(1);
    expect(pairs[0].flagged).toBe(true);
  });

  it("should not flag a one-directional mentorship", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "a" });
    await completeSession({ teacher, learner, skill: "b" });

    const pairs = await findReciprocalPairs({ minSessions: 2 });

    // A genuine mentorship is lopsided: one person mostly teaches.
    expect(pairs[0].reciprocity).toBe(0);
    expect(pairs[0].flagged).toBe(false);
  });

  it("should ignore pairs below the threshold", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    expect(await findReciprocalPairs({ minSessions: 4 })).toHaveLength(0);
  });
});

describe("Ledger reconciliation (P2-08)", () => {
  it("should report no mismatches on a healthy ledger", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await completeSession({ teacher, learner });

    const { total } = await findBalanceMismatches();

    expect(total).toBe(0);
  });

  it("should name the account when a balance drifts from its rows", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await completeSession({ teacher, learner });

    // Tamper with the cache, not the ledger — the ledger is the truth (P1-07).
    await User.updateOne({ _id: teacher.id }, { $inc: { pointsBalance: 500 } });

    const { total, offenders } = await findBalanceMismatches();

    expect(total).toBe(1);
    expect(String(offenders[0].id)).toBe(String(teacher.id));
    expect(offenders[0].difference).toBe(500);
  });
});

describe("Admin audit view (P2-08)", () => {
  it("should require an admin", async () => {
    const student = await registerUser();

    const res = await request(app).get("/api/v1/admin/audit").set(auth(student.token));

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/administrators/i);
  });

  it("should require a token", async () => {
    const res = await request(app).get("/api/v1/admin/audit");
    expect(res.status).toBe(401);
  });

  it("should publish the guards currently in force", async () => {
    const admin = await registerAdmin();

    const { body } = await request(app).get("/api/v1/admin/audit").set(auth(admin.token));

    expect(body.guards.repeatPairDecay).toBe(POINTS.REPEAT_PAIR_DECAY);
    expect(body.guards.pairSessionMaxPerWindow).toBe(POINTS.PAIR_SESSION_MAX_PER_WINDOW);
    expect(body.guards.uniqueBonusCap).toBe(POINTS.UNIQUE_BONUS_CAP);
    expect(body.guards.note).toMatch(/ADR-006/);
  });

  it("should list ledger rows with the user and session resolved", async () => {
    const admin = await registerAdmin();
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "python" });

    const { body } = await request(app).get("/api/v1/admin/audit").set(auth(admin.token));
    const award = body.ledger.transactions.find((row) => row.type === "TEACH_AWARD");

    expect(award.userId.name).toBeDefined();
    expect(award.sessionId.skill).toBe("python");
  });

  it("should filter the ledger by user and by type", async () => {
    const admin = await registerAdmin();
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    const byUser = await request(app)
      .get("/api/v1/admin/audit")
      .query({ userId: teacher.id })
      .set(auth(admin.token));

    for (const row of byUser.body.ledger.transactions) {
      expect(String(row.userId._id)).toBe(String(teacher.id));
    }

    const byType = await request(app)
      .get("/api/v1/admin/audit")
      .query({ type: "LEARN_COST" })
      .set(auth(admin.token));

    expect(byType.body.ledger.transactions).toHaveLength(1);
    expect(byType.body.ledger.transactions[0].type).toBe("LEARN_COST");
  });

  it("should report all four integrity checks as passing on healthy data", async () => {
    const admin = await registerAdmin();
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    const { body } = await request(app).get("/api/v1/admin/audit").set(auth(admin.token));

    expect(body.integrity.ledgerReconciles.pass).toBe(true);
    expect(body.integrity.orphanSettlements.pass).toBe(true);
    expect(body.integrity.bonusCapRespected.pass).toBe(true);
    expect(body.integrity.negativeBalances.pass).toBe(true);
  });

  it("should surface a flagged reciprocal pair", async () => {
    const admin = await registerAdmin();
    const alice = await registerUser();
    const bob = await registerUser();

    await completeSession({ teacher: alice, learner: bob, skill: "a" });
    await completeSession({ teacher: bob, learner: alice, skill: "b" });

    const { body } = await request(app)
      .get("/api/v1/admin/audit")
      .query({ minPairSessions: 2 })
      .set(auth(admin.token));

    expect(body.reciprocalPairs.flaggedCount).toBe(1);
    expect(body.reciprocalPairs.pairs[0].users).toHaveLength(2);
  });
});
