import { Router } from "express";
import { getMe } from "../controllers/auth.controller.js";
import {
  updateMe,
  getMyPointsHistory,
  getUserById,
  getUserSummary,
} from "../controllers/user.controller.js";
import { getMentorFeedback } from "../controllers/feedback.controller.js";
import { authMiddleware } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  updateMeSchema,
  pointsHistorySchema,
  userIdSchema,
  userSummarySchema,
  mentorFeedbackSchema,
} from "../validations/user.validation.js";

const router = Router();

/**
 * PUBLIC — the shareable profile summary (P2-03, ADR-007).
 *
 * Registered **before** `router.use(authMiddleware)` on purpose: a link that
 * renders when pasted into LinkedIn is one an anonymous crawler can fetch, and
 * every other route below this line requires a bearer token.
 *
 * This is the API's only unauthenticated read of user data. Its response shape is
 * pinned by `shareSummary`, and P3-05 should revisit it during the security pass.
 */
router.get("/:idOrHandle/summary", validate(userSummarySchema), getUserSummary);

router.use(authMiddleware);

router.get("/me", getMe);
router.patch("/me", validate(updateMeSchema), updateMe);
router.get("/me/points", validate(pointsHistorySchema), getMyPointsHistory);

// Keep after /me so "me" is never parsed as a user id.
router.get("/:userId", validate(userIdSchema), getUserById);
router.get("/:userId/feedback", validate(mentorFeedbackSchema), getMentorFeedback);

export default router;
