import dotenv from "dotenv";

dotenv.config();

const int = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const float = (value, fallback) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Points economy constants — see docs/DECISIONS.md ADR-003 and ADR-006.
 *
 * Read through getters rather than captured at import time, so the values stay
 * tunable mid-pilot (§5.1 calls for a configurable ratio) and so a test can
 * override one without reloading the module graph.
 */
export const POINTS = {
  /** Base award to the teacher on a confirmed, completed session. */
  get TEACH_AWARD() {
    return int(process.env.TEACH_AWARD, 10);
  },
  /** Deducted from the learner on the same edge. Ratio is 2:1 by default. */
  get LEARN_COST() {
    return int(process.env.LEARN_COST, 5);
  },
  /** Extra, once per distinct learner a teacher reaches for the first time. */
  get UNIQUE_LEARNER_BONUS() {
    return int(process.env.UNIQUE_LEARNER_BONUS, 3);
  },
  /** Lifetime ceiling on bonus points per teacher (§10: cap bonus effects). */
  get UNIQUE_BONUS_CAP() {
    return int(process.env.UNIQUE_BONUS_CAP, 30);
  },
  /** Starting balance, so a new learner can transact on day one. */
  get SIGNUP_SEED_GRANT() {
    return int(process.env.SIGNUP_SEED_GRANT, 20);
  },

  // ---- Anti-gaming guards (ADR-006, P2-08) ----

  /**
   * Multiplier applied per prior session this teacher has taught this same
   * learner. 0.5 gives 10 → 5 → 3 → 2. Set to 1 to disable decay entirely.
   */
  get REPEAT_PAIR_DECAY() {
    return float(process.env.REPEAT_PAIR_DECAY, 0.5);
  },
  /** Floor for the decayed award — a repeat session is worth less, never nothing. */
  get MIN_TEACH_AWARD() {
    return int(process.env.MIN_TEACH_AWARD, 2);
  },
  /** Rolling window for the per-pair session cap. */
  get PAIR_SESSION_WINDOW_DAYS() {
    return int(process.env.PAIR_SESSION_WINDOW_DAYS, 7);
  },
  /**
   * Live-or-completed sessions allowed between one pair inside that window,
   * counted in **both** directions — a one-directional cap is defeated by
   * alternating who teaches.
   */
  get PAIR_SESSION_MAX_PER_WINDOW() {
    return int(process.env.PAIR_SESSION_MAX_PER_WINDOW, 3);
  },
};

/**
 * What a teacher actually earns for a session, given how many times they have
 * already taught this same learner (ADR-006).
 *
 * The first session with each new learner is always worth full value, so breadth
 * of mentorship stays strictly more profitable than repetition with one friend.
 */
export const teachAwardFor = (priorTeachesToThisLearner = 0) => {
  const base = POINTS.TEACH_AWARD;
  const prior = Math.max(0, priorTeachesToThisLearner);

  if (prior === 0) return base;

  const decayed = Math.round(base * POINTS.REPEAT_PAIR_DECAY ** prior);
  // Never above base, never below the floor, and never above the floor when the
  // floor itself exceeds a deliberately tiny base.
  return Math.max(Math.min(POINTS.MIN_TEACH_AWARD, base), Math.min(base, decayed));
};

export default POINTS;
