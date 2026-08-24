import Session, { SESSION_STATUS } from "../models/Session.js";
import ItemPost, { ITEM_KIND, ITEM_STATUS } from "../models/ItemPost.js";
import SessionFeedback from "../models/SessionFeedback.js";
import PointsTransaction from "../models/PointsTransaction.js";
import User from "../models/User.js";
import {
  findBalanceMismatches,
  findBonusCapBreaches,
  findNegativeBalances,
  findOrphanSettlements,
} from "./guards.service.js";

/**
 * The measurement surface §6 is graded on (P2-04).
 *
 * **Every formula here is specified in `docs/METRICS.md`, which was written
 * before this file.** That ordering was a requirement, not a courtesy: §10 lists
 * "evaluation measurement ambiguity" as a project risk, and a metric invented
 * while coding is a metric shaped by whatever was convenient to query.
 *
 * Two properties this module holds to:
 *
 *  - **Nothing is counted by hand.** Every number comes from a timestamp stamped
 *    by a state transition in P1-04. The `sources` block in the response names
 *    which field each figure read, so the arithmetic can be checked.
 *  - **`null` means "not measurable in this window", never zero.** Zero requests
 *    is an absence of data; reporting 0% for it would understate the platform
 *    precisely in the period before anything launched.
 */

/** §6.1's target for the primary metric. */
export const COMPLETION_RATE_TARGET = 0.6;

/** Unit fraction to 4 places, or null when the denominator is empty. */
const rate = (numerator, denominator) =>
  denominator > 0 ? Math.round((numerator / denominator) * 10000) / 10000 : null;

const mean = (values) =>
  values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100 : null;

/**
 * Median of a numeric array, or null when empty.
 *
 * Medians rather than means for latency: one request accepted after three weeks
 * would drag a mean into meaninglessness at pilot volume (docs/METRICS.md §1).
 */
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  return Math.round(value * 100) / 100;
};

const HOUR_MS = 60 * 60 * 1000;

/**
 * Turn the query into an explicit window.
 *
 * `from` inclusive, `to` exclusive. Both optional; omitting both means all-time,
 * which is what a pilot report usually wants.
 */
export const resolveWindow = ({ from, to } = {}) => {
  const start = from ? new Date(from) : null;
  const end = to ? new Date(to) : null;

  return {
    from: start,
    to: end,
    allTime: !start && !end,
  };
};

/** `{ field: { $gte, $lt } }`, or `{}` for an all-time window. */
const windowFilter = (field, { from, to }) => {
  if (!from && !to) return {};
  const range = {};
  if (from) range.$gte = from;
  if (to) range.$lt = to;
  return { [field]: range };
};

/**
 * §1 — Session completion rate. The §6.1 primary metric.
 *
 * Cohort framing: the population is sessions **requested** in the window, and the
 * numerator is how many of those same sessions reached COMPLETED. Framing it the
 * other way — completions stamped inside the window — lets a session requested
 * beforehand into the numerator but not the denominator, so the rate can print
 * above 100%. A number that can do that cannot be judged against a 60% target.
 */
const completionMetrics = async (window) => {
  const cohort = windowFilter("requestedAt", window);

  const [
    requested,
    completed,
    accepted,
    declined,
    cancelled,
    expired,
    stillOpen,
    halfConfirmed,
    completedInWindow,
  ] = await Promise.all([
    Session.countDocuments(cohort),
    Session.countDocuments({ ...cohort, status: SESSION_STATUS.COMPLETED }),
    // Anything that was ever accepted, whatever became of it afterwards.
    Session.countDocuments({ ...cohort, acceptedAt: { $ne: null } }),
    Session.countDocuments({ ...cohort, status: SESSION_STATUS.DECLINED }),
    Session.countDocuments({ ...cohort, status: SESSION_STATUS.CANCELLED }),
    Session.countDocuments({ ...cohort, status: SESSION_STATUS.EXPIRED }),
    Session.countDocuments({
      ...cohort,
      status: { $in: [SESSION_STATUS.REQUESTED, SESSION_STATUS.ACCEPTED] },
    }),
    // Taught, but settled by only one party — the exact failure P2-07 exists to
    // prevent, and a completion the rate has lost.
    Session.countDocuments({
      ...cohort,
      status: SESSION_STATUS.ACCEPTED,
      $or: [
        { teacherConfirmed: true, learnerConfirmed: false },
        { teacherConfirmed: false, learnerConfirmed: true },
      ],
    }),
    // Activity count, reported separately. Never the rate's numerator.
    Session.countDocuments({
      ...windowFilter("completedAt", window),
      status: SESSION_STATUS.COMPLETED,
    }),
  ]);

  const completionRate = rate(completed, requested);

  // Latency from the same two stamps, read as a projection and reduced here —
  // cheaper and far more legible than a percentile pipeline at pilot volume.
  const [acceptTimes, completeTimes] = await Promise.all([
    Session.find({ ...cohort, acceptedAt: { $ne: null } })
      .select("requestedAt acceptedAt")
      .lean(),
    Session.find({ ...cohort, completedAt: { $ne: null } })
      .select("requestedAt completedAt")
      .lean(),
  ]);

  return {
    completionRate,
    target: COMPLETION_RATE_TARGET,
    /** null when the rate is null — an unmeasured window neither meets nor misses. */
    meetsTarget: completionRate === null ? null : completionRate >= COMPLETION_RATE_TARGET,
    requested,
    completed,
    funnel: {
      requested,
      accepted,
      completed,
      declined,
      cancelled,
      expired,
      stillOpen,
      halfConfirmed,
      acceptanceRate: rate(accepted, requested),
      declineRate: rate(declined, requested),
      cancelRate: rate(cancelled, requested),
      expiryRate: rate(expired, requested),
    },
    latency: {
      medianHoursToAccept: median(
        acceptTimes.map((s) => (s.acceptedAt - s.requestedAt) / HOUR_MS)
      ),
      medianHoursToComplete: median(
        completeTimes.map((s) => (s.completedAt - s.requestedAt) / HOUR_MS)
      ),
    },
    /** Completions stamped in the window, whenever they were requested. */
    completedInWindow,
  };
};

/**
 * §2 — Unique mentee reach: mean distinct learners per active mentor.
 *
 * Activity framing (`completedAt`) on purpose — this measures teaching delivered,
 * not requests made. The divergence from the completion rate's cohort framing is
 * deliberate and is why every metric names its own timestamp.
 */
const reachMetrics = async (window) => {
  const match = {
    status: SESSION_STATUS.COMPLETED,
    ...windowFilter("completedAt", window),
  };

  const perMentor = await Session.aggregate([
    { $match: match },
    {
      $lookup: {
        from: "users",
        localField: "learnerId",
        foreignField: "_id",
        as: "learner",
        pipeline: [{ $project: { branch: 1 } }],
      },
    },
    { $unwind: { path: "$learner", preserveNullAndEmptyArrays: true } },
    {
      $group: {
        _id: "$teacherId",
        sessions: { $sum: 1 },
        learners: { $addToSet: "$learnerId" },
        branches: { $addToSet: "$learner.branch" },
      },
    },
    {
      $project: {
        sessions: 1,
        reach: { $size: "$learners" },
        // A blank or missing branch is not a branch. Counting "" would credit a
        // mentor with reach across a department nobody named — filtered here
        // rather than in the $addToSet, which has no way to skip a value.
        branchReach: {
          $size: {
            $filter: {
              input: "$branches",
              cond: {
                $and: [{ $ne: ["$$this", null] }, { $ne: ["$$this", ""] }],
              },
            },
          },
        },
      },
    },
  ]);

  const [totalCompleted, activeLearners] = await Promise.all([
    Session.countDocuments(match),
    Session.distinct("learnerId", match),
  ]);

  return {
    uniqueMenteeReach: mean(perMentor.map((m) => m.reach)),
    meanBranchReach: mean(perMentor.map((m) => m.branchReach)),
    activeMentors: perMentor.length,
    activeLearners: activeLearners.length,
    totalCompletedSessions: totalCompleted,
    /** Components, so the mean can be recomputed by hand from the response. */
    distinctPairs: perMentor.reduce((sum, m) => sum + m.reach, 0),
    maxReach: perMentor.length ? Math.max(...perMentor.map((m) => m.reach)) : null,
  };
};

/**
 * §3 — Channel activity: resolved ÷ posted, per item type.
 *
 * Cohort framing on `createdAt`. `kind` is copied from the channel at creation and
 * never taken from the request body, which is what makes a per-type rate
 * trustworthy — and why ADR-002 split `lost` from `found` in the first place.
 */
const channelMetrics = async (window) => {
  const cohort = windowFilter("createdAt", window);

  const grouped = await ItemPost.aggregate([
    { $match: cohort },
    {
      $group: {
        _id: { kind: "$kind", status: "$status" },
        count: { $sum: 1 },
      },
    },
  ]);

  const byKind = {};
  for (const kind of Object.values(ITEM_KIND)) {
    byKind[kind] = { posted: 0, resolved: 0, open: 0, resolutionRate: null };
  }

  for (const row of grouped) {
    const bucket = byKind[row._id.kind];
    if (!bucket) continue;
    bucket.posted += row.count;
    if (row._id.status === ITEM_STATUS.RESOLVED) bucket.resolved += row.count;
    else bucket.open += row.count;
  }

  let posted = 0;
  let resolved = 0;
  for (const bucket of Object.values(byKind)) {
    bucket.resolutionRate = rate(bucket.resolved, bucket.posted);
    posted += bucket.posted;
    resolved += bucket.resolved;
  }

  return { byKind, posted, resolved, overallResolutionRate: rate(resolved, posted) };
};

/**
 * §4 — Clarity score, 1–5 (P2-05).
 *
 * `responseRate` ships alongside the mean deliberately: 4.5 from two responses out
 * of ninety completed sessions is not the same finding as 4.5 from seventy, and
 * the report must not let those look alike.
 */
const clarityMetrics = async (window, completedInWindow) => {
  const cohort = windowFilter("createdAt", window);

  const [rows, distributionRows] = await Promise.all([
    SessionFeedback.find(cohort).select("clarity").lean(),
    SessionFeedback.aggregate([
      { $match: cohort },
      { $group: { _id: "$clarity", count: { $sum: 1 } } },
    ]),
  ]);

  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const row of distributionRows) {
    if (distribution[row._id] !== undefined) distribution[row._id] = row.count;
  }

  return {
    clarityScore: mean(rows.map((r) => r.clarity)),
    scale: { min: 1, max: 5 },
    responseCount: rows.length,
    responseRate: rate(rows.length, completedInWindow),
    distribution,
  };
};

/**
 * §6 — Points economy, summed from the immutable ledger.
 *
 * ADR-003 accepted that the economy inflates by design. This is where that gets
 * quantified rather than merely acknowledged.
 */
const economyMetrics = async (window) => {
  const cohort = windowFilter("createdAt", window);

  const byType = await PointsTransaction.aggregate([
    { $match: cohort },
    {
      $group: {
        _id: "$type",
        total: { $sum: "$amount" },
        rows: { $sum: 1 },
      },
    },
  ]);

  const [totals] = await PointsTransaction.aggregate([
    { $match: cohort },
    {
      $group: {
        _id: null,
        minted: { $sum: { $cond: [{ $gt: ["$amount", 0] }, "$amount", 0] } },
        burned: { $sum: { $cond: [{ $lt: ["$amount", 0] }, { $abs: "$amount" }, 0] } },
        rows: { $sum: 1 },
      },
    },
  ]);

  const minted = totals?.minted ?? 0;
  const burned = totals?.burned ?? 0;

  return {
    minted,
    burned,
    net: minted - burned,
    ledgerRows: totals?.rows ?? 0,
    byType: Object.fromEntries(byType.map((row) => [row._id, { total: row.total, rows: row.rows }])),
  };
};

/** §7 — Operational assertions (P2-08). A non-zero count is a real defect. */
const integrityChecks = async () => {
  const [balances, orphans, bonusCap, negatives] = await Promise.all([
    findBalanceMismatches(),
    findOrphanSettlements(),
    findBonusCapBreaches(),
    findNegativeBalances(),
  ]);

  return {
    ledgerReconciles: {
      pass: balances.total === 0,
      offenderCount: balances.total,
      offenders: balances.offenders,
    },
    orphanSettlements: {
      // The accepted crash window in docs/STATES.md §1 — detectable by design.
      pass: orphans.length === 0,
      offenderCount: orphans.length,
      offenders: orphans,
    },
    bonusCapRespected: {
      pass: bonusCap.total === 0,
      cap: bonusCap.cap,
      offenderCount: bonusCap.total,
      offenders: bonusCap.offenders,
    },
    negativeBalances: {
      pass: negatives.total === 0,
      offenderCount: negatives.total,
      offenders: negatives.offenders,
    },
  };
};

/** Who was on the platform at all, so the rates above have a population. */
const participationMetrics = async (window) => {
  const [registered, totalUsers, listings] = await Promise.all([
    User.countDocuments(windowFilter("createdAt", window)),
    User.countDocuments({}),
    Session.countDocuments({ ...windowFilter("requestedAt", window), listingId: { $ne: null } }),
  ]);

  return {
    registeredInWindow: registered,
    totalUsers,
    requestsFromListings: listings,
  };
};

/**
 * Assemble the full report.
 *
 * Sequential rather than one big `Promise.all` across every group: the groups
 * share a connection, several are multi-query, and clarity needs the completion
 * figures to compute a response rate. At this size the ordering costs
 * milliseconds and keeps the data dependency explicit.
 */
export const computeMetrics = async ({ from, to } = {}) => {
  const window = resolveWindow({ from, to });

  const primary = await completionMetrics(window);
  const reach = await reachMetrics(window);
  const channels = await channelMetrics(window);
  const clarity = await clarityMetrics(window, primary.completedInWindow);
  const economy = await economyMetrics(window);
  const participation = await participationMetrics(window);
  const integrity = await integrityChecks();

  return {
    generatedAt: new Date(),
    window: {
      from: window.from,
      to: window.to,
      allTime: window.allTime,
      note: "from is inclusive, to is exclusive. A window ending recently is still settling — sessions requested days before `to` have not had thirty days to complete.",
    },

    primary: {
      metric: "Session completion rate (§6.1)",
      ...primary,
    },

    secondary: {
      uniqueMenteeReach: {
        metric: "Unique mentee reach (§6.2)",
        ...reach,
      },
      channelActivity: {
        metric: "Channel resolution rate by type (§6.2)",
        ...channels,
      },
      clarity: {
        metric: "Clarity score (§6.2)",
        ...clarity,
      },
      uptime: {
        metric: "Uptime (§6.2)",
        value: null,
        target: 0.99,
        reason:
          "Not derivable from application data — a database that was unreachable records nothing about having been unreachable. Requires an external probe against /health.",
        owner: "P3-04",
      },
    },

    economy,
    participation,
    integrity,

    /**
     * Which stamped field each figure reads (P1-04). This is the block that makes
     * the acceptance criterion "every number traces to a timestamp" checkable
     * rather than merely claimed.
     */
    sources: {
      completionRate: "Session.requestedAt (cohort) + Session.status = COMPLETED",
      completedInWindow: "Session.completedAt",
      acceptanceRate: "Session.acceptedAt",
      declineRate: "Session.declinedAt / status = DECLINED",
      cancelRate: "Session.cancelledAt / status = CANCELLED",
      expiryRate: "Session.expiresAt / status = EXPIRED",
      halfConfirmed: "Session.teacherConfirmedAt XOR Session.learnerConfirmedAt",
      medianHoursToAccept: "Session.acceptedAt − Session.requestedAt",
      medianHoursToComplete: "Session.completedAt − Session.requestedAt",
      uniqueMenteeReach: "Session.completedAt grouped by teacherId, distinct learnerId",
      meanBranchReach: "as above, distinct User.branch of each learner (ADR-004)",
      channelActivity: "ItemPost.createdAt (cohort) + ItemPost.status = RESOLVED, grouped by kind",
      clarity: "SessionFeedback.createdAt + SessionFeedback.clarity",
      economy: "PointsTransaction.createdAt + signed amount",
      uptime: "not application data — external probe (P3-04)",
    },
  };
};

export default { computeMetrics, resolveWindow, COMPLETION_RATE_TARGET };
