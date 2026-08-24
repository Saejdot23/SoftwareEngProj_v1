import asyncHandler from "../utils/asyncHandler.js";
import { getLeaderboard, clearSnapshot } from "../services/leaderboard.service.js";

/**
 * GET /leaderboard — the reputation board (P2-02).
 *
 * Served from a snapshot recomputed at most every `LEADERBOARD_CACHE_MS`. The
 * response states `cached`, `generatedAt`, and `nextRefreshAt` rather than
 * implying it is live: a leaderboard a few minutes behind is fine, one that lies
 * about its freshness is not.
 *
 * `you` carries the caller's own standing even when they are outside the page, so
 * the board says something to every student and not only to the leaders.
 */
export const getLeaderboardPage = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;

  const board = await getLeaderboard({ page, limit, userId: req.user._id });

  res.status(200).json({
    success: true,
    ranking: {
      orderedBy: ["points", "uniqueMentees", "sessionsTaught", "memberSince"],
      eligibility: "At least one completed session, in either role (ADR-005).",
      note: "Ties share a rank. The unique-learner bonus is inside `points`; `bonusPoints` shows how much of it came from reaching new learners.",
    },
    ...board,
  });
});

/**
 * POST /leaderboard/refresh — drop the cached snapshot. ADMIN only.
 *
 * For the case where an admin has just corrected something and does not want to
 * explain a five-minute lag to whoever is watching.
 */
export const refreshLeaderboard = asyncHandler(async (req, res) => {
  clearSnapshot();
  const board = await getLeaderboard({ page: 1, limit: 20, userId: req.user._id });

  res.status(200).json({ success: true, message: "Leaderboard snapshot rebuilt", ...board });
});
