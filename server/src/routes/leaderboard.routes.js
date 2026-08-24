import { Router } from "express";
import { z } from "zod";
import {
  getLeaderboardPage,
  refreshLeaderboard,
} from "../controllers/leaderboard.controller.js";
import { authMiddleware, adminMiddleware } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { paginationQuery } from "../validations/common.validation.js";

const router = Router();

const leaderboardQuerySchema = z.object({
  query: z.object({
    ...paginationQuery,
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

router.use(authMiddleware);

router.get("/", validate(leaderboardQuerySchema), getLeaderboardPage);

// Forcing a rebuild reveals nothing, but it does let a caller bypass the cache
// that exists to bound the query — so it is admin-only.
router.post("/refresh", adminMiddleware, refreshLeaderboard);

export default router;
