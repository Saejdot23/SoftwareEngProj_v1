import ApiError from "../utils/ApiError.js";

/**
 * Per-account login throttling (P3-05).
 *
 * `docs/DECISIONS.md` records the problem this exists to solve. The Phase 1
 * limiter is **per IP**, and a campus sits behind NAT: every student on campus
 * wifi can share one public address. Set low enough to stop a password-guessing
 * attack, it locks out the entire pilot during any busy period — and the §6.2
 * uptime metric records that outage as our fault. Phase 1 mitigated it by raising
 * the ceiling to 300, which is a trade, not a fix: it protects availability by
 * giving an attacker 300 guesses per window.
 *
 * The real fix is to throttle the thing being attacked rather than the network the
 * attack arrives from. A brute-force attempt targets **one account with many
 * passwords**, so counting failures per email address makes the limit tight where
 * it matters (a handful of wrong passwords for one account is already abnormal)
 * and irrelevant to a lecture hall of students each logging into their own.
 *
 * Two properties worth stating plainly:
 *
 *  - **Only failures count.** A successful login clears the counter, so a student
 *    who mistypes twice and then succeeds is not one attempt from a lockout.
 *  - **The store is in-process.** ADR-001 rules out Redis for Phases 1–3, so with
 *    more than one API instance an attacker gets the budget once per instance.
 *    That is a real limit, recorded in `docs/SCALE.md` alongside the Socket.IO
 *    constraint rather than left implied — and it is still strictly better than
 *    the per-IP-only limit it replaces.
 */

const int = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** Failed attempts allowed against one account before it is refused. */
const maxAttempts = () => int(process.env.LOGIN_MAX_ATTEMPTS_PER_ACCOUNT, 10);

/** How long the counter remembers a failure. */
const windowMs = () => int(process.env.LOGIN_ATTEMPT_WINDOW_MS, 15 * 60 * 1000);

/** email → { count, firstAt, expiresAt } */
const attempts = new Map();

/**
 * Drop expired entries.
 *
 * Called on write rather than on a timer: a `setInterval` would keep the event
 * loop alive and hold the process open in tests, and at pilot scale the map is
 * small enough that an occasional sweep costs nothing.
 */
const sweep = (now) => {
  for (const [key, entry] of attempts) {
    if (entry.expiresAt <= now) attempts.delete(key);
  }
};

const keyFor = (email) => String(email ?? "").trim().toLowerCase();

/** Test seam, and a way for an admin to clear a lockout without a restart. */
export const resetLoginAttempts = (email) => {
  if (email === undefined) attempts.clear();
  else attempts.delete(keyFor(email));
};

/** Current failure count for an account, for the 429 message and for tests. */
export const loginAttemptsFor = (email) => attempts.get(keyFor(email))?.count ?? 0;

/**
 * Record a failed login. Called by the auth controller, not by this middleware,
 * because only the controller knows whether the credentials were actually wrong.
 */
export const recordLoginFailure = (email) => {
  const key = keyFor(email);
  if (!key) return;

  const now = Date.now();
  sweep(now);

  const existing = attempts.get(key);
  if (existing && existing.expiresAt > now) {
    existing.count += 1;
    return;
  }

  attempts.set(key, { count: 1, firstAt: now, expiresAt: now + windowMs() });
};

/** Clear the counter after a successful login. */
export const clearLoginFailures = (email) => {
  attempts.delete(keyFor(email));
};

/**
 * Refuse a login for an account that has already failed too many times.
 *
 * Mounted before the controller, so a locked account costs no bcrypt comparison —
 * which also removes the CPU-exhaustion angle of a password-spray attack.
 *
 * Deliberately **not** applied to registration or refresh: registration has no
 * account to attack yet, and a refresh token is high-entropy rather than guessable.
 */
export const loginThrottle = (req, res, next) => {
  const email = keyFor(req.body?.email);
  if (!email) return next();

  const now = Date.now();
  const entry = attempts.get(email);

  if (!entry || entry.expiresAt <= now) {
    if (entry) attempts.delete(email);
    return next();
  }

  if (entry.count < maxAttempts()) return next();

  const minutes = Math.max(1, Math.ceil((entry.expiresAt - now) / 60000));

  // The message does not say whether the account exists — the same reason the
  // credential error is deliberately uniform.
  return next(
    new ApiError(
      429,
      `Too many failed sign-in attempts for this account. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or reset your password.`
    )
  );
};

export default { loginThrottle, recordLoginFailure, clearLoginFailures, resetLoginAttempts };
