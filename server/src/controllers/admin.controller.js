import asyncHandler from "../utils/asyncHandler.js";
import { computeMetrics } from "../services/metrics.service.js";
import {
  findReciprocalPairs,
  findBalanceMismatches,
  findOrphanSettlements,
  findBonusCapBreaches,
  findNegativeBalances,
  listTransactions,
} from "../services/guards.service.js";
import { POINTS } from "../config/points.js";

/**
 * GET /admin/metrics — the §6 measurement surface (P2-04).
 *
 * Every formula is specified in `docs/METRICS.md`, written before the engine.
 * Nothing here is counted by hand: the `sources` block in the response names the
 * timestamp behind each figure, so the arithmetic can be checked against the
 * database rather than taken on trust.
 *
 * Query: `from`, `to` (ISO dates; `from` inclusive, `to` exclusive; omit both for
 * all-time).
 */
export const getMetrics = asyncHandler(async (req, res) => {
  const { from, to } = req.query;

  const metrics = await computeMetrics({ from, to });

  res.status(200).json({ success: true, ...metrics });
});

/**
 * GET /admin/audit — the points-gaming audit view (P2-08).
 *
 * Prevention and detection together, because a guard that blocks is only half the
 * answer: an admin still has to be able to see a pattern the guard *permitted*.
 * Read-only by construction — the ledger model refuses every mutation path, so
 * correcting a balance means appending a compensating movement, never editing
 * history.
 */
export const getAudit = asyncHandler(async (req, res) => {
  const { page = 1, limit = 50, userId, type, minPairSessions = 4 } = req.query;

  const [ledger, pairs, balances, orphans, bonusCap, negatives] = await Promise.all([
    listTransactions({ page, limit, userId, type }),
    findReciprocalPairs({ minSessions: minPairSessions }),
    findBalanceMismatches(),
    findOrphanSettlements(),
    findBonusCapBreaches(),
    findNegativeBalances(),
  ]);

  res.status(200).json({
    success: true,

    /** The guards currently in force, so a number can be read against its rule. */
    guards: {
      teachAward: POINTS.TEACH_AWARD,
      learnCost: POINTS.LEARN_COST,
      uniqueLearnerBonus: POINTS.UNIQUE_LEARNER_BONUS,
      uniqueBonusCap: POINTS.UNIQUE_BONUS_CAP,
      repeatPairDecay: POINTS.REPEAT_PAIR_DECAY,
      minTeachAward: POINTS.MIN_TEACH_AWARD,
      pairSessionWindowDays: POINTS.PAIR_SESSION_WINDOW_DAYS,
      pairSessionMaxPerWindow: POINTS.PAIR_SESSION_MAX_PER_WINDOW,
      note: "A repeat session with the same learner is worth max(minTeachAward, round(teachAward × decay^priorSessions)) — see ADR-006.",
    },

    /**
     * Pairs trading in both directions. Surfaced, not blocked: the ADR-006 decay
     * already removes most of the profit, and a false positive should cost an
     * admin a glance rather than a student their account.
     */
    reciprocalPairs: {
      threshold: minPairSessions,
      flaggedCount: pairs.filter((p) => p.flagged).length,
      pairs,
    },

    integrity: {
      ledgerReconciles: { pass: balances.total === 0, ...balances },
      orphanSettlements: {
        pass: orphans.length === 0,
        total: orphans.length,
        offenders: orphans,
        note: "The accepted crash window in docs/STATES.md §1 — a settled session whose ledger rows never landed. Detectable by design; cannot double-pay.",
      },
      bonusCapRespected: { pass: bonusCap.total === 0, ...bonusCap },
      negativeBalances: { pass: negatives.total === 0, ...negatives },
    },

    ledger,
  });
});
