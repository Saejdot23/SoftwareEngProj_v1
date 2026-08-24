import mongoose from "mongoose";
import User from "../models/User.js";
import Session, { SESSION_STATUS } from "../models/Session.js";
import PointsTransaction, { TRANSACTION_TYPE } from "../models/PointsTransaction.js";
import PairStat from "../models/PairStat.js";
import { POINTS, teachAwardFor } from "../config/points.js";

/**
 * The points engine.
 *
 * ADR-001 keeps us on MongoDB, which means no multi-document transactions. So
 * every guarantee here is built from single-document atomic operations, and the
 * ordering below is load-bearing rather than incidental. docs/STATES.md §1
 * spells out the contract; the short version:
 *
 *   - One conditional update is the settlement gate, so a concurrent
 *     double-confirm pays exactly once.
 *   - Balances move only through atomic operators, never read-modify-write.
 *   - Every movement writes an immutable ledger row, so a balance can always be
 *     reconciled from history.
 *   - The pair's history is read **before** the teacher is credited, because
 *     ADR-006 makes it the input to the amount.
 */

/** Append one immutable row to the ledger. */
const recordTransaction = ({ userId, sessionId = null, type, amount, balanceAfter, note = "" }) =>
  PointsTransaction.create({ userId, sessionId, type, amount, balanceAfter, note });

/**
 * Give a new user their starting balance (ADR-003).
 *
 * Without this a new learner has zero points and cannot request anything, so the
 * learner half of the core loop would be unreachable on day one.
 */
export const grantSignupPoints = async (userId) => {
  const grant = POINTS.SIGNUP_SEED_GRANT;
  if (grant <= 0) return null;

  const user = await User.findOneAndUpdate(
    { _id: userId },
    { $inc: { pointsBalance: grant } },
    { new: true, projection: { pointsBalance: 1 } }
  );
  if (!user) return null;

  await recordTransaction({
    userId,
    type: TRANSACTION_TYPE.SIGNUP_GRANT,
    amount: grant,
    balanceAfter: user.pointsBalance,
    note: "Signup seed grant",
  });

  return user.pointsBalance;
};

/**
 * Settle a session that both parties have confirmed: move the points, write the
 * ledger, update pair stats and counters.
 *
 * Safe to call more than once — only the first call settles. Returns
 * `{ settled: false }` when there was nothing to do.
 */
export const settleSession = async (sessionId) => {
  const now = new Date();

  // ---- 1. The gate ----------------------------------------------------------
  // A single-document conditional update. Under a concurrent double-confirm,
  // exactly one caller matches `settledAt: null`; everyone else gets null back
  // and does nothing. This is what makes the double-confirm pay once.
  const session = await Session.findOneAndUpdate(
    {
      _id: sessionId,
      status: SESSION_STATUS.ACCEPTED,
      teacherConfirmed: true,
      learnerConfirmed: true,
      settledAt: null,
    },
    {
      $set: {
        status: SESSION_STATUS.COMPLETED,
        completedAt: now,
        settledAt: now,
      },
    },
    { new: true }
  );

  if (!session) {
    return { settled: false, session: null };
  }

  const { teacherId, learnerId } = session;

  // ---- 2. Debit the learner -------------------------------------------------
  // One atomic pipeline update, floored at zero, incrementing the counter in the
  // same write. `new: false` hands back the pre-image, which is how we learn the
  // amount actually taken without a racy read-then-write.
  const cost = POINTS.LEARN_COST;
  const learnerBefore = await User.findOneAndUpdate(
    { _id: learnerId },
    [
      {
        $set: {
          pointsBalance: { $max: [0, { $subtract: ["$pointsBalance", cost] }] },
          sessionsTaken: { $add: ["$sessionsTaken", 1] },
        },
      },
    ],
    { new: false, projection: { pointsBalance: 1 } }
  );

  let actualDebit = 0;
  if (learnerBefore) {
    const learnerBalanceAfter = Math.max(0, learnerBefore.pointsBalance - cost);
    actualDebit = learnerBefore.pointsBalance - learnerBalanceAfter;

    if (actualDebit > 0) {
      await recordTransaction({
        userId: learnerId,
        sessionId,
        type: TRANSACTION_TYPE.LEARN_COST,
        amount: -actualDebit,
        balanceAfter: learnerBalanceAfter,
        note:
          actualDebit < cost
            ? `Partial debit: balance was ${learnerBefore.pointsBalance}, cost ${cost}`
            : `Learned: ${session.skill}`,
      });
    }
  }

  // ---- 3. Pair history, which sets the price ---------------------------------
  // Upsert-and-return-pre-image tells us both whether this teacher had reached
  // this learner before (the bonus condition) and how many times (the ADR-006
  // decay input). Done before the credit, because it decides the amount.
  const { userLowId, userHighId, teacherField } = PairStat.canonicalPair(teacherId, learnerId);

  const pairBefore = await PairStat.findOneAndUpdate(
    { userLowId, userHighId },
    {
      $inc: { sessionCount: 1, [teacherField]: 1 },
      $set: { lastSessionAt: now },
      $setOnInsert: { firstSessionAt: now },
    },
    { upsert: true, new: false }
  );

  const priorTeaches = pairBefore?.[teacherField] ?? 0;
  const firstTimeTeachingThisLearner = priorTeaches === 0;

  // ---- 4. Credit the teacher ------------------------------------------------
  // The award decays with repeat sessions against the same learner (ADR-006), so
  // an A↔B loop yields 10, 5, 3, 2, 2… while every new learner is worth full
  // value. Nothing may read POINTS.TEACH_AWARD as "what the teacher got" — the
  // ledger row and session.pointsAwarded are the record.
  const award = teachAwardFor(priorTeaches);
  let totalAward = 0;

  const teacherAfterAward = await User.findOneAndUpdate(
    { _id: teacherId },
    { $inc: { pointsBalance: award, sessionsTaught: 1 } },
    { new: true, projection: { pointsBalance: 1 } }
  );

  if (teacherAfterAward) {
    totalAward = award;
    await recordTransaction({
      userId: teacherId,
      sessionId,
      type: TRANSACTION_TYPE.TEACH_AWARD,
      amount: award,
      balanceAfter: teacherAfterAward.pointsBalance,
      // The note explains the smaller number, so a decayed award reads as a rule
      // rather than a bug during dispute resolution (§5.1).
      note: firstTimeTeachingThisLearner
        ? `Taught: ${session.skill}`
        : `Taught: ${session.skill} (repeat #${priorTeaches + 1} with this learner, reduced from ${POINTS.TEACH_AWARD})`,
    });
  }

  // ---- 5. The unique-learner bonus -----------------------------------------
  let bonusApplied = false;

  if (firstTimeTeachingThisLearner && teacherAfterAward) {
    await User.updateOne({ _id: teacherId }, { $inc: { uniqueMenteeCount: 1 } });

    const bonus = POINTS.UNIQUE_LEARNER_BONUS;
    const cap = POINTS.UNIQUE_BONUS_CAP;

    if (bonus > 0) {
      // The cap lives in the match, not in an if-statement, so two concurrent
      // settlements cannot both squeeze past the ceiling (§10).
      const teacherAfterBonus = await User.findOneAndUpdate(
        { _id: teacherId, bonusPointsEarned: { $lte: cap - bonus } },
        { $inc: { pointsBalance: bonus, bonusPointsEarned: bonus } },
        { new: true, projection: { pointsBalance: 1 } }
      );

      if (teacherAfterBonus) {
        bonusApplied = true;
        totalAward += bonus;
        await recordTransaction({
          userId: teacherId,
          sessionId,
          type: TRANSACTION_TYPE.UNIQUE_LEARNER_BONUS,
          amount: bonus,
          balanceAfter: teacherAfterBonus.pointsBalance,
          note: "First session teaching this learner",
        });
      }
    }
  }

  // ---- 6. Audit copies on the session --------------------------------------
  const settled = await Session.findOneAndUpdate(
    { _id: sessionId },
    {
      $set: {
        pointsAwarded: totalAward,
        pointsDeducted: actualDebit,
        bonusApplied,
        /** Which repeat this was, so the audit view can explain the amount. */
        pairSessionIndex: priorTeaches + 1,
      },
    },
    { new: true }
  );

  return { settled: true, session: settled };
};

/**
 * Recompute a balance by summing the ledger.
 *
 * The account balance is a cache; these rows are the truth. Used by the P1-10
 * invariant tests and available to the P2-08 admin audit view.
 */
export const reconcileBalance = async (userId) => {
  const [result] = await PointsTransaction.aggregate([
    { $match: { userId: new mongoose.Types.ObjectId(String(userId)) } },
    { $group: { _id: null, total: { $sum: "$amount" } } },
  ]);

  return result?.total ?? 0;
};

export default { grantSignupPoints, settleSession, reconcileBalance };
