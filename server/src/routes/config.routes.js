import { Router } from "express";
import { authMiddleware } from "../middleware/auth.middleware.js";
import { POINTS } from "../config/points.js";

const router = Router();

/**
 * GET /config
 *
 * The economy constants (ADR-003, ADR-006), so the client can quote a real cost
 * instead of a hardcoded literal that drifts the moment the values are tuned
 * mid-pilot.
 */
router.get("/", authMiddleware, (req, res) => {
  res.status(200).json({
    success: true,
    points: {
      teachAward: POINTS.TEACH_AWARD,
      learnCost: POINTS.LEARN_COST,
      uniqueLearnerBonus: POINTS.UNIQUE_LEARNER_BONUS,
      uniqueBonusCap: POINTS.UNIQUE_BONUS_CAP,
      signupSeedGrant: POINTS.SIGNUP_SEED_GRANT,
    },
    /**
     * The anti-gaming rules, published so the UI can explain a smaller award or a
     * refused request in the rule's own terms rather than as an unexplained error.
     */
    guards: {
      repeatPairDecay: POINTS.REPEAT_PAIR_DECAY,
      minTeachAward: POINTS.MIN_TEACH_AWARD,
      pairSessionWindowDays: POINTS.PAIR_SESSION_WINDOW_DAYS,
      pairSessionMaxPerWindow: POINTS.PAIR_SESSION_MAX_PER_WINDOW,
    },
  });
});

export default router;
