/**
 * Profile serialisers.
 *
 * One place that decides what leaves the server, so a new field on the User
 * schema can't accidentally leak into a response. `password` and `refreshToken`
 * are never in any shape here.
 */

/**
 * Mean clarity rating from the denormalised sum/count (P2-05).
 *
 * Works on lean objects as well as hydrated documents, because most callers here
 * are handed the result of a `.populate()`. Rounded to one decimal — the
 * underlying data is 1–5 integers, and printing 4.333333 implies a precision the
 * sample size does not support.
 */
const meanClarity = (user) => {
  const count = user?.clarityScoreCount ?? 0;
  if (!count) return null;
  return Math.round(((user.clarityScoreSum ?? 0) / count) * 10) / 10;
};

/** The full profile — only ever returned to the account's own owner. */
export const selfProfile = (user) => ({
  id: user._id,
  name: user.name,
  handle: user.handle ?? null,
  email: user.email,
  avatar: user.avatar,
  university: user.university,
  branch: user.branch,
  year: user.year,
  role: user.role,
  skillsOffered: user.skillsOffered ?? [],
  skillsWanted: user.skillsWanted ?? [],
  pointsBalance: user.pointsBalance ?? 0,
  sessionsTaught: user.sessionsTaught ?? 0,
  sessionsTaken: user.sessionsTaken ?? 0,
  uniqueMenteeCount: user.uniqueMenteeCount ?? 0,
  bonusPointsEarned: user.bonusPointsEarned ?? 0,
  clarityScore: meanClarity(user),
  clarityRatings: user.clarityScoreCount ?? 0,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

/**
 * What other signed-in students see. Deliberately no email — §4.3 restricts
 * signup to verified college addresses, which is not the same as publishing them.
 */
export const publicProfile = (user) => ({
  id: user._id,
  name: user.name,
  handle: user.handle ?? null,
  avatar: user.avatar,
  branch: user.branch,
  year: user.year,
  skillsOffered: user.skillsOffered ?? [],
  pointsBalance: user.pointsBalance ?? 0,
  sessionsTaught: user.sessionsTaught ?? 0,
  uniqueMenteeCount: user.uniqueMenteeCount ?? 0,
  clarityScore: meanClarity(user),
  clarityRatings: user.clarityScoreCount ?? 0,
});

/**
 * The **unauthenticated** share summary behind `/p/:handle` (P2-03, ADR-007).
 *
 * Written out field by field rather than derived from `publicProfile`, on
 * purpose. This is the only shape in the API that an anonymous crawler can read,
 * so it must not inherit changes: adding a field to the signed-in public profile
 * should never make it world-readable as a side effect.
 *
 * Absent by design — asserted by test in P2-10:
 *   - `email`               (§4.3: verified, not published)
 *   - `skillsWanted`        (what someone wants to learn is not a credential)
 *   - `university`, `role`  (not part of a mentorship claim)
 *   - every token and secret
 *
 * `rank` is supplied by the caller rather than read off the user, because rank is
 * a property of the whole board (P2-02), not of one row.
 */
export const shareSummary = (user, { rank = null, rankOf = null } = {}) => ({
  id: user._id,
  handle: user.handle ?? null,
  name: user.name,
  avatar: user.avatar,
  branch: user.branch || null,
  year: user.year ?? null,
  skillsOffered: user.skillsOffered ?? [],
  points: user.pointsBalance ?? 0,
  sessionsTaught: user.sessionsTaught ?? 0,
  sessionsTaken: user.sessionsTaken ?? 0,
  uniqueMentees: user.uniqueMenteeCount ?? 0,
  clarityScore: meanClarity(user),
  clarityRatings: user.clarityScoreCount ?? 0,
  rank,
  /** How many ranked students the rank is out of, so "4th" has a denominator. */
  rankOf,
  memberSince: user.createdAt,
});

/**
 * Field list for `.populate()` calls that feed `publicProfile`.
 *
 * Keep in step with the fields `publicProfile` and `meanClarity` actually read —
 * a missing projection here shows up as a silently null clarity score, not as an
 * error.
 */
export const PUBLIC_POPULATE_FIELDS =
  "name handle avatar branch year skillsOffered pointsBalance sessionsTaught uniqueMenteeCount clarityScoreSum clarityScoreCount";

/**
 * Field list for a chat message's sender.
 *
 * **Was leaking email** (found in the P3-05 review): the populate in
 * `channel.controller.js` and `socket.service.js` read
 * `"name email avatar department year role"`, so every message in every channel
 * shipped the sender's address to everyone who could read the channel. §4.3
 * restricts signup to verified college addresses, which is not the same as
 * publishing them, and this file had already made that call everywhere else.
 *
 * It also selected `department`, deprecated by ADR-004 and written by nothing, so
 * the branch line under a sender's name had been rendering empty since Phase 1.
 *
 * `role` is kept on purpose. A staff badge is *intended* disclosure — the point is
 * that an official reply is identifiable — which is a different kind of thing from
 * an email address. It lives here rather than in `PUBLIC_POPULATE_FIELDS` so it
 * stays a property of chat instead of leaking into every surface that populates a
 * user.
 */
export const MESSAGE_SENDER_FIELDS = `${PUBLIC_POPULATE_FIELDS} role`;
