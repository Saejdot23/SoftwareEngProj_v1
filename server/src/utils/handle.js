import User from "../models/User.js";

/**
 * Public handles for `/p/:handle` (ADR-007).
 *
 * Every account needs one whether or not the student ever picks it, otherwise the
 * share feature is dead for anyone who does not visit their profile — so
 * registration assigns one automatically and the owner may change it later.
 */

/** Matches the `handle` validator on the User schema. Keep the two in step. */
export const HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{2,29}$/;

/** Reserved so a handle can never shadow a client route or an API path. */
const RESERVED = new Set([
  "admin",
  "api",
  "channels",
  "config",
  "health",
  "leaderboard",
  "login",
  "logout",
  "me",
  "notifications",
  "p",
  "profile",
  "register",
  "sessions",
  "settings",
  "skills",
  "users",
]);

/**
 * Strip a display name down to handle-legal characters.
 *
 * Returns "" when nothing usable survives — a name written entirely in a
 * non-Latin script, for example — and the caller falls back to a random handle
 * rather than producing something broken.
 */
export const slugifyName = (name = "") =>
  String(name)
    .toLowerCase()
    .normalize("NFKD")
    // Drop the combining marks NFKD just split off, so "José" becomes "jose" and
    // not "jos-e" — the next replace would otherwise turn each mark into a hyphen.
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/g, "");

const randomSuffix = () => Math.random().toString(36).slice(2, 6);

export const isReservedHandle = (handle) => RESERVED.has(String(handle).toLowerCase());

/**
 * Find a free handle near the user's name.
 *
 * Checks availability then writes, which is a race — two simultaneous
 * registrations of the same name can both see a handle as free. The unique index
 * is what actually decides, so the caller must treat a duplicate-key error as
 * "try again", and `assignHandle` below does.
 */
export const suggestHandle = async (name) => {
  const base = slugifyName(name);
  const stem = base.length >= 3 && !isReservedHandle(base) ? base : `student-${randomSuffix()}`;

  if (!(await User.exists({ handle: stem }))) return stem;

  // A few name-shaped attempts before falling back to pure randomness, so the
  // common collision reads as "priya-2" rather than "priya-k3f9".
  for (let n = 2; n <= 9; n += 1) {
    const candidate = `${stem.slice(0, 28)}-${n}`;
    if (!(await User.exists({ handle: candidate }))) return candidate;
  }

  return `${stem.slice(0, 25)}-${randomSuffix()}`;
};

/**
 * Assign a handle to a user that has none, retrying past a lost race.
 *
 * Best-effort by design: a handle is a convenience, and failing registration
 * because a nickname collided four times would be the wrong trade. The user id
 * still resolves a summary URL (ADR-007), so a handle-less account degrades to a
 * longer link rather than a broken feature.
 */
export const assignHandle = async (userId, name) => {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const handle = await suggestHandle(name);
    try {
      // Conditional on `handle` still being unset, so this cannot overwrite a
      // handle the user chose between the read and the write.
      const updated = await User.findOneAndUpdate(
        { _id: userId, handle: { $in: [null, undefined] } },
        { $set: { handle } },
        { new: true, projection: { handle: 1 } }
      );
      if (updated) return updated.handle;

      // Already had one — nothing to do.
      const existing = await User.findById(userId).select("handle").lean();
      return existing?.handle ?? null;
    } catch (error) {
      // 11000 is the unique index rejecting a lost race. Anything else is real.
      if (error?.code !== 11000) throw error;
    }
  }

  return null;
};

export default { assignHandle, suggestHandle, slugifyName, isReservedHandle, HANDLE_PATTERN };
