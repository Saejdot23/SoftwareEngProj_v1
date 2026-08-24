import mongoose from "mongoose";
import Session, { SESSION_STATUS } from "../models/Session.js";
import PairStat from "../models/PairStat.js";
import User from "../models/User.js";
import PointsTransaction from "../models/PointsTransaction.js";
import ApiError from "../utils/ApiError.js";
import { POINTS } from "../config/points.js";

/**
 * Points-gaming guards and the queries behind the admin audit view (P2-08).
 *
 * §10 names points-gaming as a risk. Phase 1 shipped three defences — both-party
 * confirmation, the first-session-only bonus, and a lifetime bonus cap — and
 * ADR-006 records the gap they left: two students could still run unlimited
 * sessions against each other and collect the full award every time.
 *
 * Two guards close it. The decay lives in the points engine because it changes an
 * amount; the rate limit lives here because it rejects a request before anything
 * is created.
 *
 * Detection sits alongside prevention on purpose. A guard that blocks is only
 * half the answer — an admin still has to be able to *see* a pattern that the
 * guard permitted but that looks wrong.
 */

/** Sessions that count against the pair limit: live or already completed. */
const COUNTS_AGAINST_LIMIT = [
  SESSION_STATUS.REQUESTED,
  SESSION_STATUS.ACCEPTED,
  SESSION_STATUS.COMPLETED,
];

/**
 * Refuse a new request when this pair has already had too many recently.
 *
 * Counted in **both** directions — a one-directional cap is defeated by simply
 * alternating who teaches, which is exactly the wash trade being prevented.
 * `REQUESTED` and `ACCEPTED` count too, so the limit cannot be sidestepped by
 * queueing requests that settle later.
 *
 * Throws 429 rather than 400: this is a rate limit, and the message names when
 * the pair can transact again so the answer is actionable.
 */
export const assertPairSessionLimit = async (userA, userB) => {
  const max = POINTS.PAIR_SESSION_MAX_PER_WINDOW;
  const windowDays = POINTS.PAIR_SESSION_WINDOW_DAYS;

  if (max <= 0 || windowDays <= 0) return; // Guard disabled by configuration.

  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

  const recent = await Session.find({
    status: { $in: COUNTS_AGAINST_LIMIT },
    requestedAt: { $gte: since },
    $or: [
      { teacherId: userA, learnerId: userB },
      { teacherId: userB, learnerId: userA },
    ],
  })
    .select("requestedAt")
    .sort({ requestedAt: 1 })
    .lean();

  if (recent.length < max) return;

  // The oldest session in the window is the one whose expiry frees a slot.
  const freesAt = new Date(recent[0].requestedAt.getTime() + windowDays * 24 * 60 * 60 * 1000);

  throw new ApiError(
    429,
    `You and this student already have ${recent.length} sessions in the last ${windowDays} days, which is the limit. ` +
      `Points reward reaching new people, not repeating with the same partner — try someone new, or come back after ${freesAt.toDateString()}.`
  );
};

/**
 * Pairs whose sessions run suspiciously in both directions.
 *
 * A genuine mentorship is usually lopsided: one person mostly teaches. A pair
 * that alternates evenly across many sessions is the shape of two accounts
 * trading points, so it is surfaced with a reason rather than silently blocked —
 * the ADR-006 decay already removes most of the profit, and a false positive
 * should cost an admin a glance, not a student their account.
 */
export const findReciprocalPairs = async ({ minSessions = 4, limit = 25 } = {}) => {
  const pairs = await PairStat.find({ sessionCount: { $gte: minSessions } })
    .sort({ sessionCount: -1 })
    .limit(limit)
    .populate("userLowId", "name handle email pointsBalance")
    .populate("userHighId", "name handle email pointsBalance")
    .lean();

  return pairs.map((pair) => {
    const low = pair.teachCountByLow ?? 0;
    const high = pair.teachCountByHigh ?? 0;
    const total = low + high;
    // 1.0 = perfectly alternating, 0 = entirely one-directional.
    const reciprocity = total > 0 ? 1 - Math.abs(low - high) / total : 0;

    return {
      users: [
        { id: pair.userLowId?._id, name: pair.userLowId?.name, handle: pair.userLowId?.handle },
        { id: pair.userHighId?._id, name: pair.userHighId?.name, handle: pair.userHighId?.handle },
      ],
      sessionCount: pair.sessionCount,
      teachCountByLow: low,
      teachCountByHigh: high,
      reciprocity: Math.round(reciprocity * 100) / 100,
      firstSessionAt: pair.firstSessionAt,
      lastSessionAt: pair.lastSessionAt,
      flagged: reciprocity >= 0.6 && total >= minSessions,
    };
  });
};

/**
 * Every user whose balance disagrees with the sum of their ledger rows.
 *
 * The balance on the account is a cache; the ledger is the truth (P1-07). An
 * empty result is the assertion that holds — a non-empty one is a real defect and
 * names the accounts, because "reconciliation failed" without ids is not
 * actionable.
 */
export const findBalanceMismatches = async ({ limit = 25 } = {}) => {
  const sums = await PointsTransaction.aggregate([
    { $group: { _id: "$userId", ledgerTotal: { $sum: "$amount" } } },
  ]);

  const byUser = new Map(sums.map((row) => [String(row._id), row.ledgerTotal]));

  const users = await User.find({}).select("name handle pointsBalance").lean();

  const mismatches = [];
  for (const user of users) {
    const ledgerTotal = byUser.get(String(user._id)) ?? 0;
    if (ledgerTotal !== user.pointsBalance) {
      mismatches.push({
        id: user._id,
        name: user.name,
        handle: user.handle ?? null,
        pointsBalance: user.pointsBalance,
        ledgerTotal,
        difference: user.pointsBalance - ledgerTotal,
      });
    }
  }

  return { total: mismatches.length, offenders: mismatches.slice(0, limit) };
};

/**
 * Settled sessions with no ledger rows.
 *
 * This is the crash window docs/STATES.md §1 accepted and promised to report: a
 * process death between the settlement gate and the money movement leaves a
 * COMPLETED session that never paid. It cannot double-pay, and it is detectable —
 * this is the detector.
 */
export const findOrphanSettlements = async ({ limit = 25 } = {}) => {
  const orphans = await Session.aggregate([
    { $match: { settledAt: { $ne: null } } },
    {
      $lookup: {
        from: "pointstransactions",
        localField: "_id",
        foreignField: "sessionId",
        as: "ledgerRows",
      },
    },
    { $match: { ledgerRows: { $size: 0 } } },
    { $project: { skill: 1, teacherId: 1, learnerId: 1, settledAt: 1 } },
    { $sort: { settledAt: -1 } },
    { $limit: limit },
  ]);

  return orphans;
};

/** Anyone past the §10 bonus ceiling — the cap is enforced in the write, so this should stay empty. */
export const findBonusCapBreaches = async () => {
  const cap = POINTS.UNIQUE_BONUS_CAP;
  const offenders = await User.find({ bonusPointsEarned: { $gt: cap } })
    .select("name handle bonusPointsEarned")
    .limit(25)
    .lean();

  return { cap, total: offenders.length, offenders };
};

/** Balances below zero. The schema forbids it; this proves it. */
export const findNegativeBalances = async () => {
  const offenders = await User.find({ pointsBalance: { $lt: 0 } })
    .select("name handle pointsBalance")
    .limit(25)
    .lean();

  return { total: offenders.length, offenders };
};

/**
 * Paginated ledger across all users — the P2-08 audit view.
 *
 * Optionally scoped to one user. Read-only by construction: the model refuses
 * every mutation path, so there is no "correct this row" action to expose here,
 * and an admin who needs to fix a balance has to append a compensating movement
 * rather than edit history.
 */
export const listTransactions = async ({ page = 1, limit = 50, userId, type } = {}) => {
  const filter = {};
  if (userId) filter.userId = new mongoose.Types.ObjectId(String(userId));
  if (type) filter.type = type;

  const skip = (page - 1) * limit;

  const [transactions, total] = await Promise.all([
    PointsTransaction.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("userId", "name handle email")
      .populate("sessionId", "skill status completedAt pairSessionIndex pointsAwarded")
      .lean(),
    PointsTransaction.countDocuments(filter),
  ]);

  return {
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    totalTransactions: total,
    transactions,
  };
};

export default {
  assertPairSessionLimit,
  findReciprocalPairs,
  findBalanceMismatches,
  findOrphanSettlements,
  findBonusCapBreaches,
  findNegativeBalances,
  listTransactions,
};
