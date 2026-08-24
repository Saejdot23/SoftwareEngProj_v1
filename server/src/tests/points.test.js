import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import Session from "../models/Session.js";
import User from "../models/User.js";
import PointsTransaction from "../models/PointsTransaction.js";
import PairStat from "../models/PairStat.js";
import { POINTS, teachAwardFor } from "../config/points.js";
import { reconcileBalance } from "../services/points.service.js";
import { registerUser, auth, clearData, completeSession, balanceOf } from "./helpers.js";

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

describe("Points on completion (P1-07)", () => {
  it("should award the teacher more than it costs the learner", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "python" });

    // §5.1: teaching pays more than learning costs, by a fixed ratio. The first
    // session with a given learner also carries the unique-learner bonus.
    expect(await balanceOf(teacher.id)).toBe(SEED + AWARD + BONUS);
    expect(await balanceOf(learner.id)).toBe(SEED - COST);
    expect(AWARD).toBeGreaterThan(COST);
  });

  it("should increment the session counters on both sides", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    const teacherRow = await User.findById(teacher.id).lean();
    const learnerRow = await User.findById(learner.id).lean();

    expect(teacherRow.sessionsTaught).toBe(1);
    expect(teacherRow.sessionsTaken).toBe(0);
    expect(teacherRow.uniqueMenteeCount).toBe(1);
    expect(learnerRow.sessionsTaken).toBe(1);
    expect(learnerRow.sessionsTaught).toBe(0);
  });

  it("should write a ledger row for every movement, with a matching balanceAfter", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const { sessionId } = await completeSession({ teacher, learner, skill: "rust" });

    const rows = await PointsTransaction.find({ sessionId }).lean();
    const byType = Object.fromEntries(rows.map((r) => [r.type, r]));

    expect(rows).toHaveLength(3);
    expect(byType.TEACH_AWARD.amount).toBe(AWARD);
    expect(byType.UNIQUE_LEARNER_BONUS.amount).toBe(BONUS);
    expect(byType.LEARN_COST.amount).toBe(-COST);

    // balanceAfter is the account state at the moment the row was applied.
    expect(byType.LEARN_COST.balanceAfter).toBe(SEED - COST);
    expect(byType.UNIQUE_LEARNER_BONUS.balanceAfter).toBe(SEED + AWARD + BONUS);

    // §5.1 auditability: every row names the session that caused it.
    for (const row of rows) {
      expect(String(row.sessionId)).toBe(String(sessionId));
    }
  });

  it("should record audit copies on the session itself", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const { sessionId } = await completeSession({ teacher, learner });
    const session = await Session.findById(sessionId).lean();

    expect(session.pointsAwarded).toBe(AWARD + BONUS);
    expect(session.pointsDeducted).toBe(COST);
    expect(session.bonusApplied).toBe(true);
  });

  it("should let a balance be reconciled from the ledger alone", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    // The balance on the account is a cache; these rows are the truth.
    expect(await reconcileBalance(teacher.id)).toBe(await balanceOf(teacher.id));
    expect(await reconcileBalance(learner.id)).toBe(await balanceOf(learner.id));
  });
});

describe("Double-settlement protection (P1-07)", () => {
  it("should pay once when confirm is called repeatedly after completion", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const { sessionId } = await completeSession({ teacher, learner });

    for (let i = 0; i < 5; i++) {
      await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));
      await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(learner.token));
    }

    expect(await balanceOf(teacher.id)).toBe(SEED + AWARD + BONUS);
    expect(await balanceOf(learner.id)).toBe(SEED - COST);
    expect(await PointsTransaction.countDocuments({ sessionId, type: "TEACH_AWARD" })).toBe(1);
  });

  it("should pay once when both parties confirm simultaneously", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const created = await request(app)
      .post("/api/v1/sessions")
      .set(auth(learner.token))
      .send({ teacherId: teacher.id, skill: "python" });
    const sessionId = created.body.session._id;
    await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));

    // The settlement gate is a single conditional document update, so exactly one
    // of these can match settledAt: null.
    await Promise.all([
      request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token)),
      request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(learner.token)),
    ]);

    const session = await Session.findById(sessionId).lean();
    expect(session.status).toBe("COMPLETED");

    expect(await PointsTransaction.countDocuments({ sessionId, type: "TEACH_AWARD" })).toBe(1);
    expect(await PointsTransaction.countDocuments({ sessionId, type: "LEARN_COST" })).toBe(1);
    expect(await balanceOf(teacher.id)).toBe(SEED + AWARD + BONUS);
    expect(await balanceOf(learner.id)).toBe(SEED - COST);
  });
});

describe("Unique-learner bonus (P1-07)", () => {
  it("should pay the bonus on a first session and not on a repeat with the same learner", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner, skill: "python" });
    expect(await balanceOf(teacher.id)).toBe(SEED + AWARD + BONUS);

    // Same pair again: no bonus, and since ADR-006 the base award decays too. This
    // assertion was updated in P2-10 rather than deleted — the old flat-award
    // expectation was the thing the guard was added to change.
    await completeSession({ teacher, learner, skill: "rust" });
    const secondAward = teachAwardFor(1);
    expect(await balanceOf(teacher.id)).toBe(SEED + AWARD + BONUS + secondAward);
    expect(secondAward).toBeLessThan(AWARD);

    const teacherRow = await User.findById(teacher.id).lean();
    expect(teacherRow.sessionsTaught).toBe(2);
    expect(teacherRow.uniqueMenteeCount).toBe(1);
  });

  it("should count a new learner as unique even if that learner taught them before", async () => {
    const alice = await registerUser();
    const bob = await registerUser();

    // Bob teaches Alice, then Alice teaches Bob. The pair row is shared, but the
    // directional counters are what the bonus reads.
    await completeSession({ teacher: bob, learner: alice, skill: "python" });
    await completeSession({ teacher: alice, learner: bob, skill: "guitar" });

    const aliceRow = await User.findById(alice.id).lean();
    expect(aliceRow.uniqueMenteeCount).toBe(1);

    // One pair row, both directions recorded — the shape P2-08 needs to spot a
    // wash trade.
    const pairs = await PairStat.find({}).lean();
    expect(pairs).toHaveLength(1);
    expect(pairs[0].sessionCount).toBe(2);
    expect(pairs[0].teachCountByLow).toBe(1);
    expect(pairs[0].teachCountByHigh).toBe(1);
  });

  it("should raise uniqueMenteeCount once per distinct learner", async () => {
    const teacher = await registerUser();
    const learnerA = await registerUser();
    const learnerB = await registerUser();

    await completeSession({ teacher, learner: learnerA });
    await completeSession({ teacher, learner: learnerB });

    const teacherRow = await User.findById(teacher.id).lean();
    expect(teacherRow.uniqueMenteeCount).toBe(2);
    expect(teacherRow.sessionsTaught).toBe(2);
    expect(await balanceOf(teacher.id)).toBe(SEED + 2 * AWARD + 2 * BONUS);
  });

  it("should stop paying the bonus once the cap is reached", async () => {
    // §10 requires bonus effects be capped. Lowered here so the ceiling is
    // reachable in two sessions instead of ten.
    const originalCap = process.env.UNIQUE_BONUS_CAP;
    process.env.UNIQUE_BONUS_CAP = String(BONUS * 2);

    try {
      const teacher = await registerUser();
      const learners = [await registerUser(), await registerUser(), await registerUser()];

      for (const learner of learners) {
        await completeSession({ teacher, learner });
      }

      const teacherRow = await User.findById(teacher.id).lean();

      // Three unique learners, but only two bonuses fit under the cap.
      expect(teacherRow.uniqueMenteeCount).toBe(3);
      expect(teacherRow.bonusPointsEarned).toBe(BONUS * 2);
      expect(teacherRow.pointsBalance).toBe(SEED + 3 * AWARD + 2 * BONUS);
      expect(
        await PointsTransaction.countDocuments({
          userId: teacher.id,
          type: "UNIQUE_LEARNER_BONUS",
        })
      ).toBe(2);
    } finally {
      if (originalCap === undefined) delete process.env.UNIQUE_BONUS_CAP;
      else process.env.UNIQUE_BONUS_CAP = originalCap;
    }
  });
});

describe("Balance floor (P1-07)", () => {
  it("should never let a balance go negative", async () => {
    const teacherA = await registerUser();
    const teacherB = await registerUser();
    const learner = await registerUser();

    // Exactly one session's worth of points.
    await User.updateOne({ _id: learner.id }, { $set: { pointsBalance: COST } });

    // Two sessions accepted while the learner could still afford one.
    const ids = [];
    for (const teacher of [teacherA, teacherB]) {
      const created = await request(app)
        .post("/api/v1/sessions")
        .set(auth(learner.token))
        .send({ teacherId: teacher.id, skill: "python" });
      const sessionId = created.body.session._id;
      await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));
      ids.push({ sessionId, teacher });
    }

    for (const { sessionId, teacher } of ids) {
      await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));
      await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(learner.token));
    }

    // The debit is floored at zero, so the second settlement takes what is left
    // (nothing) rather than pushing the account below zero.
    expect(await balanceOf(learner.id)).toBe(0);

    const debits = await PointsTransaction.find({ userId: learner.id, type: "LEARN_COST" }).lean();
    expect(debits).toHaveLength(1);
    expect(debits[0].amount).toBe(-COST);
    for (const row of debits) {
      expect(row.balanceAfter).toBeGreaterThanOrEqual(0);
    }

    // Both sessions still completed — the teaching happened either way.
    expect(await Session.countDocuments({ status: "COMPLETED" })).toBe(2);
  });

  it("should reject a schema-level attempt to store a negative balance", async () => {
    const { id } = await registerUser();

    const user = await User.findById(id);
    user.pointsBalance = -1;

    await expect(user.save()).rejects.toThrow();
  });

  it("should reject a fractional balance", async () => {
    const { id } = await registerUser();

    const user = await User.findById(id);
    user.pointsBalance = 10.5;

    await expect(user.save()).rejects.toThrow(/whole number/);
  });
});

describe("Ledger immutability (P1-07)", () => {
  let rowId;

  beforeEach(async () => {
    const { id } = await registerUser();
    const row = await PointsTransaction.findOne({ userId: id }).lean();
    rowId = row._id;
  });

  it("should refuse every mutation path through the model", async () => {
    // An audit trail that can be quietly edited is not an audit trail. Mongo has
    // no immutability primitive, so the model layer is where this is enforced.
    await expect(
      PointsTransaction.updateOne({ _id: rowId }, { $set: { amount: 9999 } })
    ).rejects.toThrow(/append-only/);

    await expect(
      PointsTransaction.findOneAndUpdate({ _id: rowId }, { $set: { amount: 9999 } })
    ).rejects.toThrow(/append-only/);

    await expect(PointsTransaction.updateMany({}, { $set: { amount: 0 } })).rejects.toThrow(
      /append-only/
    );

    await expect(PointsTransaction.deleteOne({ _id: rowId })).rejects.toThrow(/append-only/);
    await expect(PointsTransaction.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(PointsTransaction.findOneAndDelete({ _id: rowId })).rejects.toThrow(
      /append-only/
    );
  });

  it("should refuse a re-save of an existing row", async () => {
    const row = await PointsTransaction.findById(rowId);
    row.note = "tampered";

    await expect(row.save()).rejects.toThrow(/append-only/);
  });

  it("should leave the row untouched after every rejected attempt", async () => {
    await PointsTransaction.updateOne({ _id: rowId }, { $set: { amount: 9999 } }).catch(() => {});
    await PointsTransaction.deleteOne({ _id: rowId }).catch(() => {});

    const row = await PointsTransaction.findById(rowId).lean();
    expect(row).not.toBeNull();
    expect(row.amount).toBe(SEED);
  });
});
