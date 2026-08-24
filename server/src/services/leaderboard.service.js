import User from "../models/User.js";

/**
 * Leaderboard aggregation with a cached snapshot (P2-02, ADR-005).
 *
 * Two decisions are worth reading the ADR for, because neither is obvious:
 *
 *  - **Eligibility.** Only accounts with at least one completed session appear.
 *    ADR-003 grants every signup 20 points, so ranking the raw table would put
 *    untouched new accounts above students who have only ever learned.
 *  - **Visibility.** The unique-learner bonus is already inside `pointsBalance`,
 *    so it affects rank whether or not anyone can see it. Every row therefore
 *    carries `uniqueMentees` and `bonusPoints` explicitly — the Phase 2 exit
 *    criteria ask for the bonus to be visible *in rank*, not merely applied.
 */

const int = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** How long a snapshot is served before it is recomputed. ~5 minutes (P2-02). */
const cacheMs = () => int(process.env.LEADERBOARD_CACHE_MS, 5 * 60 * 1000);

/** Ceiling on snapshot size, so one query can never read an unbounded table. */
const maxRows = () => int(process.env.LEADERBOARD_MAX_ROWS, 500);

/**
 * The sort that defines rank, in one place.
 *
 * Points first (§5.1's reputation signal), then breadth of mentorship, then
 * volume taught, then seniority as a stable final tie-break — without that last
 * key, two identical rows could swap places between snapshots for no reason and
 * the board would look broken.
 */
const RANK_SORT = { pointsBalance: -1, uniqueMenteeCount: -1, sessionsTaught: -1, createdAt: 1 };

/** Fields that decide or explain a rank. Everything else is noise on this surface. */
const ROW_FIELDS = {
  name: 1,
  handle: 1,
  avatar: 1,
  branch: 1,
  year: 1,
  pointsBalance: 1,
  sessionsTaught: 1,
  sessionsTaken: 1,
  uniqueMenteeCount: 1,
  bonusPointsEarned: 1,
  clarityScoreSum: 1,
  clarityScoreCount: 1,
  createdAt: 1,
};

/**
 * Everyone who has completed at least one session in either role.
 *
 * Applied in the query rather than in the client, so an ineligible account cannot
 * be revealed by paging past the visible rows.
 */
const ELIGIBLE = {
  $expr: { $gt: [{ $add: ["$sessionsTaught", "$sessionsTaken"] }, 0] },
};

let snapshot = null; // { rows, generatedAt, totalRanked }

/**
 * Assign competition ranks: equal scores share a rank and the next distinct score
 * skips (1, 2, 2, 4).
 *
 * Ties are compared on the same keys the sort used, minus `createdAt` — two rows
 * that differ only by signup date are genuinely tied on merit, and printing them
 * as 2nd and 3rd would invent a distinction the data does not contain.
 */
const withRanks = (users) => {
  let lastRank = 0;
  let lastKey = null;

  return users.map((user, index) => {
    const key = `${user.pointsBalance}:${user.uniqueMenteeCount}:${user.sessionsTaught}`;
    const rank = key === lastKey ? lastRank : index + 1;

    lastKey = key;
    lastRank = rank;

    return {
      rank,
      id: user._id,
      name: user.name,
      handle: user.handle ?? null,
      avatar: user.avatar ?? "",
      branch: user.branch || null,
      year: user.year ?? null,
      points: user.pointsBalance ?? 0,
      sessionsTaught: user.sessionsTaught ?? 0,
      sessionsTaken: user.sessionsTaken ?? 0,
      uniqueMentees: user.uniqueMenteeCount ?? 0,
      /** The §5.1 bonus contribution, surfaced so a rank can be explained. */
      bonusPoints: user.bonusPointsEarned ?? 0,
      clarityScore: user.clarityScoreCount
        ? Math.round((user.clarityScoreSum / user.clarityScoreCount) * 10) / 10
        : null,
      clarityRatings: user.clarityScoreCount ?? 0,
    };
  });
};

const isFresh = (snap) => Boolean(snap) && Date.now() - snap.generatedAt.getTime() < cacheMs();

/**
 * Recompute the board.
 *
 * One indexed read of the eligible set, ranked in memory. At pilot scale (§6.3
 * targets 20–30 users) that is trivially cheap; the cache exists so that stays
 * true if a leaderboard page ends up polled by every open tab on campus.
 */
const rebuild = async () => {
  const [users, totalRanked] = await Promise.all([
    User.find(ELIGIBLE).select(ROW_FIELDS).sort(RANK_SORT).limit(maxRows()).lean(),
    User.countDocuments(ELIGIBLE),
  ]);

  snapshot = { rows: withRanks(users), generatedAt: new Date(), totalRanked };
  return snapshot;
};

/** The current snapshot, rebuilt if stale. */
export const getSnapshot = async ({ force = false } = {}) => {
  if (!force && isFresh(snapshot)) {
    return { ...snapshot, cached: true };
  }
  const fresh = await rebuild();
  return { ...fresh, cached: false };
};

/**
 * Drop the cached snapshot.
 *
 * Used by the tests, which would otherwise assert against a board computed for a
 * previous test's users — and available to an admin who has just corrected a
 * balance and does not want to explain a five-minute lag.
 */
export const clearSnapshot = () => {
  snapshot = null;
};

/**
 * One page of the board, plus the caller's own standing.
 *
 * `you` is what makes the board usable for the 480th student: a leaderboard that
 * only shows the top 20 tells everyone else nothing about themselves, and §5.1
 * wants points to motivate participation rather than decorate the leaders.
 */
export const getLeaderboard = async ({ page = 1, limit = 20, userId } = {}) => {
  const { rows, generatedAt, cached, totalRanked } = await getSnapshot();

  const start = (page - 1) * limit;
  const pageRows = rows.slice(start, start + limit);

  return {
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(rows.length / limit)),
    totalRanked,
    /** Rows beyond this are not ranked at all — stated, not silently dropped. */
    snapshotRows: rows.length,
    truncated: totalRanked > rows.length,
    generatedAt,
    cached,
    nextRefreshAt: new Date(generatedAt.getTime() + cacheMs()),
    rows: pageRows,
    you: userId ? await standingFor(userId, rows) : null,
  };
};

/**
 * The caller's own row and rank.
 *
 * Read from the snapshot when they are in it, which keeps the rank consistent
 * with the tie-breaks above. Past the snapshot cap there is no cheap way to
 * reproduce the compound ordering, so it falls back to a points-only count and
 * says so via `approximate` — an approximate number that admits it is one is
 * fine; one that pretends otherwise is not.
 */
const standingFor = async (userId, rows) => {
  const mine = rows.find((row) => String(row.id) === String(userId));
  if (mine) return { ...mine, ranked: true, approximate: false };

  const user = await User.findById(userId).select(ROW_FIELDS).lean();
  if (!user) return null;

  const eligible = (user.sessionsTaught ?? 0) + (user.sessionsTaken ?? 0) > 0;
  if (!eligible) {
    // Not on the board yet, and told why — the fix is one completed session.
    return {
      ...withRanks([user])[0],
      rank: null,
      ranked: false,
      approximate: false,
      reason: "Complete a session in either role to join the leaderboard.",
    };
  }

  const above = await User.countDocuments({
    ...ELIGIBLE,
    pointsBalance: { $gt: user.pointsBalance ?? 0 },
  });

  return {
    ...withRanks([user])[0],
    rank: above + 1,
    ranked: true,
    approximate: true,
  };
};

/**
 * One user's rank, for the shareable profile summary (P2-03).
 *
 * Reuses the same snapshot so a shared card and the board agree. Returns nulls
 * rather than throwing for an unranked user — a profile with no completed
 * sessions is a normal thing to share, it just has no rank to show yet.
 */
export const getRankFor = async (userId) => {
  const { rows, totalRanked } = await getSnapshot();
  const standing = await standingFor(userId, rows);

  return {
    rank: standing?.ranked ? standing.rank : null,
    rankOf: totalRanked,
    approximate: Boolean(standing?.approximate),
  };
};

export default { getLeaderboard, getSnapshot, getRankFor, clearSnapshot };
