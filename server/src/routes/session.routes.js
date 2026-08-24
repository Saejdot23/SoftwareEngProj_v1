import { Router } from "express";
import {
  createSessionRequest,
  getMySessions,
  getSession,
  acceptSession,
  declineSession,
  cancelSession,
  confirmSession,
} from "../controllers/session.controller.js";
import { submitFeedback, getSessionFeedback } from "../controllers/feedback.controller.js";
import { authMiddleware } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  createSessionSchema,
  getSessionsSchema,
  sessionIdSchema,
  submitFeedbackSchema,
} from "../validations/session.validation.js";

const router = Router();

router.use(authMiddleware);

router.post("/", validate(createSessionSchema), createSessionRequest);
router.get("/", validate(getSessionsSchema), getMySessions);
router.get("/:sessionId", validate(sessionIdSchema), getSession);

// State transitions — see docs/STATES.md §1.
router.post("/:sessionId/accept", validate(sessionIdSchema), acceptSession);
router.post("/:sessionId/decline", validate(sessionIdSchema), declineSession);
router.post("/:sessionId/cancel", validate(sessionIdSchema), cancelSession);
router.post("/:sessionId/confirm", validate(sessionIdSchema), confirmSession);

// Clarity feedback (P2-05) — learner only, after COMPLETED.
router.post("/:sessionId/feedback", validate(submitFeedbackSchema), submitFeedback);
router.get("/:sessionId/feedback", validate(sessionIdSchema), getSessionFeedback);

export default router;
