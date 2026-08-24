/**
 * College-email gating — the §4.3 trust layer (P3-05).
 *
 * §4.3 makes verified college email the foundation of the whole trust premise:
 * every other guarantee in the system (that a mentor is a real student, that a
 * points balance belongs to one person) rests on an account being hard to forge.
 * A bypass here does not weaken one feature, it invalidates the premise.
 *
 * Phase 1 shipped the check but left `UNIVERSITY_EMAIL_DOMAIN` blank, so it was
 * inert. Turning it on exposed two real defects in the original check, both fixed
 * here and both covered by test.
 */

/** Parse the configured domain list. Comma-separated, so a college with a separate student subdomain works. */
export const allowedDomains = () =>
  String(process.env.UNIVERSITY_EMAIL_DOMAIN ?? "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);

export const isGatingEnabled = () => allowedDomains().length > 0;

/** Everything after the last `@`. Null when the address has no usable domain. */
const domainOf = (email) => {
  const at = String(email ?? "").lastIndexOf("@");
  if (at < 0) return null;
  const domain = String(email).slice(at + 1).trim().toLowerCase();
  return domain || null;
};

/** Everything before the last `@`. */
const localPartOf = (email) => {
  const at = String(email ?? "").lastIndexOf("@");
  return at < 0 ? String(email ?? "") : String(email).slice(0, at);
};

/**
 * Does this address belong to an allowed domain?
 *
 * **Defect 1, fixed here.** The Phase 1 check was
 * `emailDomain.endsWith(domain)`, which accepts `evil-thapar.edu` for a
 * configured domain of `thapar.edu` — anyone who can register a lookalike domain
 * could mint "verified" accounts. An exact match, or a match on a dot-delimited
 * subdomain, is the correct test.
 */
export const isAllowedDomain = (email) => {
  const domains = allowedDomains();
  if (domains.length === 0) return true; // Gating disabled.

  const domain = domainOf(email);
  if (!domain) return false;

  return domains.some((allowed) => domain === allowed || domain.endsWith(`.${allowed}`));
};

/**
 * Does the address use a plus-alias or dot-alias?
 *
 * **Defect 2, fixed here.** Nothing stopped one student registering
 * `me@thapar.edu`, `me+1@thapar.edu`, `me+2@thapar.edu` — all of which deliver to
 * the same inbox on most mail systems. That is a §10 points-gaming hole rather
 * than a mere annoyance: the ADR-006 pair guards count *accounts*, so a second
 * self-owned account defeats them, and the §6.2 unique-mentee metric would count
 * one person as several distinct learners.
 *
 * Only the plus form is rejected. Dot-insensitivity is a Gmail convention and not
 * a property of institutional mail, so treating `first.last@` as an alias of
 * `firstlast@` would refuse legitimate addresses.
 */
export const usesPlusAlias = (email) => localPartOf(email).includes("+");

/**
 * Validate a registration address, returning a human-readable reason on refusal.
 *
 * Returns `{ ok: true }` or `{ ok: false, reason }`. A caller turns the reason
 * into a 400 — the messages name what to do rather than merely refusing.
 */
export const checkSignupEmail = (email) => {
  if (usesPlusAlias(email)) {
    return {
      ok: false,
      reason:
        "Register with your plain college address. Aliases with a + are not accepted, because they deliver to an inbox that already has an account.",
    };
  }

  if (!isAllowedDomain(email)) {
    const domains = allowedDomains();
    return {
      ok: false,
      reason: `Registration is restricted to ${domains.map((d) => `@${d}`).join(" or ")} addresses.`,
    };
  }

  return { ok: true };
};

export default { allowedDomains, isGatingEnabled, isAllowedDomain, usesPlusAlias, checkSignupEmail };
