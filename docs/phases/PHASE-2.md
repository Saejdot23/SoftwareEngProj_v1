# Phase 2 — Discovery, Reputation, Measurement (Weeks 4–6, indicative Sep 12 → Oct 3)

**Goal:** The §9.2 subsequent deliverables, plus the measurement surface §6 is graded on.

**Exit criteria**
- ☑ Skill Swap landing recommends listings by tag overlap.
- ☑ Leaderboard live, with the unique-mentee bonus visible in rank.
- ☑ Profile summary shareable/exportable.
- ☑ An admin metrics endpoint computes session completion rate and all secondary metrics directly
  from DB timestamps — no manual counting.

| ID | Status | Task | Owner | Depends on |
|---|---|---|---|---|
| P2-01 | ☑ | Tag-overlap recommendation endpoint | SK | P1-05 |
| P2-02 | ☑ | Leaderboard aggregation + cached snapshot | SS | P1-07 |
| P2-03 | ☑ | Shareable public profile summary | SR | P1-03 |
| P2-04 | ☑ | Metrics engine + `GET /admin/metrics` + `docs/METRICS.md` | SK | P1-04 |
| P2-05 | ☑ | 1–5 clarity feedback capture | RJ | — |
| P2-06 | ☑ | Search, filtering, compound indexes | RJ | P1-05 |
| P2-07 | ☑ | Session notifications (in-app, optional email) | SR | P1-06 |
| P2-08 | ☑ | Points-gaming guards + admin audit view | SS | P1-07 |
| P2-09 | ☑ | Frontend: Skill Swap landing, leaderboard UI | SK, SR | P2-01, P2-02 |
| P2-10 | ☑ | Tests: ranking, aggregation, metric formulas | RJ | P2-04 |

### Acceptance criteria

**P2-01** — `GET /listings/recommended`: score = |user.skillsWanted ∩ listing.tags|, tie-break on
recency, own listings excluded, empty-wanted-list falls back to recent listings. Plain heuristic
only — §5.2 explicitly disclaims personalization, and §4.3 rules out ML matching.

**P2-02** — Aggregation returns rank, sessionsTaught, sessionsTaken, uniqueMentees, points.
Snapshot cached (~5 min) rather than recomputed per request.

**P2-03** — Public read-only `GET /users/:id/summary` and a `/p/:handle` page: name, branch,
skills, points, sessions taught/taken, rank. Open-graph tags so a LinkedIn paste renders; copy-link
plus PNG or PDF export. Nothing private leaks — assert in test.

**P2-04** — Formulas written down before coding: completion rate = COMPLETED ÷ REQUESTED in window
(the §6.1 primary metric, target ≥60%); unique mentee reach = mean distinct learners per active
mentor; channel activity = RESOLVED ÷ posted per type. Admin-only. Every number traces to a
timestamp from P1-04.

**P2-07** — **Highest-leverage task in this phase.** Completion rate is the graded primary metric
and it collapses if people don't notice incoming requests. Notify on request, accept, and
confirm-needed.

**P2-08** — Per-pair session rate limit, diminishing returns on repeat pairs, bonus cap enforced
server-side, admin transaction audit view. Directly answers the §10 points-gaming risk.

### Scope notes

Decisions taken during the phase, each with an ADR (per the maintenance protocol in
[`README.md`](README.md)):

| ADR | Task | What it settles |
|---|---|---|
| [ADR-005](../DECISIONS.md) | P2-02 | Leaderboard ranks on points, excludes accounts with no completed session, caches one snapshot |
| [ADR-006](../DECISIONS.md) | P2-08 | Diminishing returns per pair, plus a per-pair rate limit counting both directions |
| [ADR-007](../DECISIONS.md) | P2-03 | Public summaries are unauthenticated and addressed by a handle; OG tags are injected server-side |

Three things landed beyond the written criteria, each because the criterion as stated would not have
worked:

- **A second recommendation fallback** (P2-01) for a learner whose goals nobody teaches. The criteria
  name only the empty-want-list case; an accurate empty page for the other case is the §10
  low-mentor-supply risk in miniature.
- **A `handle` field and server-side OG injection** (P2-03). The criteria name a `/p/:handle` page and
  open-graph tags, and neither was reachable: no handle existed, and tags set from React are invisible
  to a crawler.
- **A leaderboard eligibility filter** (P2-02). Ranking the raw table would have put untouched new
  accounts above students who had only learned, because ADR-003 grants every signup 20 points.

Carried into Phase 3:

- **Email notifications are not wired up.** P2-07 lists email as optional; there is one documented seam
  (`EMAIL_ENABLED`) rather than a transport that silently drops mail. P3-10 should report that the
  pilot ran on in-app notifications.
- **The leaderboard cache is per process.** With more than one API instance, two students can see
  snapshots up to `LEADERBOARD_CACHE_MS` apart. **P3-02** owns the horizontal-scale statement and
  should name this rather than leave it implied.
- **The snapshot truncates past `LEADERBOARD_MAX_ROWS`** (default 500), beyond which a caller's own
  rank falls back to a points-only count and is flagged `approximate`.
- **The public summary is the API's only unauthenticated read of user data.** **P3-05** should
  re-examine it during the security pass.

### Status log
| Date | Task | Status | Note |
|---|---|---|---|
| 2026-08-23 | P2-04 | ☑ | `docs/METRICS.md` written **first**, then the engine against it. Completion rate is cohort-based on `requestedAt`: the activity framing (completions stamped in the window) can print above 100%, which is not a number the ≥60% target can be judged against. Reach deliberately uses `completedAt` instead and says so. `null` means unmeasured, never zero. Uptime returns `null` with a reason — a database that was unreachable records nothing about having been unreachable (P3-04 owns the probe). |
| 2026-08-23 | P2-01 | ☑ | Set intersection in one aggregation, owner populated afterwards through the same public field list every other listing response uses. Two fallbacks, not one: an empty want-list **and** a want-list nobody teaches. The second was not in the criteria — an accurate empty page is the §10 low-mentor-supply risk in miniature — so the response carries `basis` and the UI states which it got. |
| 2026-08-23 | P2-02 | ☑ | ADR-005. Eligibility filter added: the ADR-003 seed grant would otherwise rank untouched new accounts above students who had only learned. `bonusPoints` on every row, because the bonus was already inside `points` and therefore already affecting rank, invisibly. Snapshot reports `cached` / `generatedAt` / `nextRefreshAt` — a stale board that admits its age is fine, one that implies it is live is not. |
| 2026-08-23 | P2-06 | ☑ | Weighted text index over title/tags/description replaces the unindexed title-only regex. Kept a substring fallback: a word index cannot match the prefix `pyth`, and students type prefixes. It also catches a text index that is still building, so search degrades instead of 500ing. `search` in the response says which path answered. |
| 2026-08-23 | P2-05 | ☑ | Learner rates the teacher, once, after completion, immutable at the model layer. One-per-session held by a unique index rather than a pre-check that would race. Comments reach the mentor without the rater's name — anonymity is what keeps the signal honest rather than polite. Mean denormalised onto the user, which is only safe *because* the rows cannot be edited. |
| 2026-08-23 | P2-07 | ☑ | In-app, live over Socket.IO with a 60s poll behind it, so a dropped connection degrades to "late" rather than "silently broken". Delivery never fails the transition that caused it. Found and fixed a real defect while wiring the bell: `useSocket` opened one connection per consumer, so every page would have held two sockets per user and delivered each notification twice — the hook now shares one reference-counted connection. **Email is not wired up**: one documented seam, not a half-transport that drops mail. Stated in README and API.md, and P3-10 should state it too. |
| 2026-08-23 | P2-08 | ☑ | ADR-006. Found a real gap Phase 1 left: both-party confirmation, the first-session-only bonus, and the bonus cap all held, but a pair could still run unlimited sessions and collect the full base award every time — +10 to the pair per session for zero extra reach. Two guards: award decays per repeat with the same learner (10 → 5 → 3 → 2), and a per-pair rate limit counting **both** directions and open requests, since a one-directional cap is defeated by alternating who teaches. The decayed amount and its repeat index are written to the ledger and the session, so a smaller number reads as a rule during a §5.1 dispute. |
| 2026-08-23 | P2-03 | ☑ | ADR-007. Three things the criteria implied but did not spell out: the endpoint has to be **unauthenticated** or no crawler can read it; there was no `handle` field, so one is now assigned at registration rather than on demand (otherwise the feature is dead for anyone who never opens their profile); and open-graph tags set from React never reach a crawler, so Express injects them into the built `index.html`. `shareSummary` is written out field by field rather than derived from `publicProfile`, so a field added to the signed-in shape cannot leak by inheritance — the exact field list is pinned by test. PNG export is SVG → canvas, no new dependency. |
| 2026-08-23 | P2-09 | ☑ | Skill Swap opens on "For you". Leaderboard page, notification bell in the shell, rating flow on completed sessions, share panel with copy-link and PNG, public `/p/:handle` page outside the shell (a stranger has no nav), and an `/admin` page for the metrics and audit endpoints — P2-08 says "audit **view**", and the endpoints were cheap to render once they existed. |
| 2026-08-23 | P2-10 | ☑ | 174 new tests across 8 files, 254 total. Metric assertions are written against the formulas in `docs/METRICS.md`, so code and document disagreeing fails the suite. The P1-10 flat-award assertion was **updated, not deleted** — it was the behaviour ADR-006 deliberately changed. Smoke test extended from 43 to 79 checks and run against a live server. |
