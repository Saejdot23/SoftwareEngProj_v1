# Architecture Decision Record — UniVerse

One entry per decision that constrains implementation. Section references (§) point at
`projectProposal.pdf`. Scope changes get a new ADR here **and** an edit to the relevant phase file
in the same commit.

---

## ADR-001 — Primary datastore stays MongoDB

- **Date:** 2026-08-22
- **Status:** Accepted
- **Task:** P1-00

### Context

Proposal §5.3 commits to MongoDB. The existing server matches it: Mongoose 8, models `User` /
`Channel` / `Message`, and a test suite driving `mongodb-memory-server`. A separate design document
argued for migrating to PostgreSQL + Prisma and adding Redis, BullMQ, and LiveKit, on the grounds
that a credit ledger wants ACID multi-row writes, DB-enforced idempotency (`@unique` on an
idempotency key), and SQL aggregation for leaderboards.

Those arguments are technically sound for a production credit economy. They are not decisive here.

### Decision

Stay on MongoDB/Mongoose for the full project. The Postgres proposal moves to
`docs/future/skillswap/` and is marked superseded so no one builds against it.

Reasoning, in priority order:

1. §5.3 is the submitted commitment. Diverging from it needs a stronger justification than
   engineering preference.
2. §2 makes time-to-value the primary heuristic. A data-layer migration spends Phase 1 — the phase
   that has to produce a working core loop.
3. Nothing in the §6 evaluation criteria requires ledger-grade guarantees. The graded metrics are
   session completion rate, unique mentee reach, channel resolution rate, clarity score, and
   uptime.
4. The integrity concerns are answerable above the database, in P1-07: append-only
   `PointsTransaction`, one write path for award + deduct + balance update, an idempotency guard,
   and both-party confirmation before anything moves.

### Consequences

- LiveKit, BullMQ, and Redis are out of scope for Phases 1–3.
- P1-07 carries the burden the database will not. App-level idempotency must be **proven by test**
  in P1-10, not assumed.
- **Known limitation, to state plainly in the P3-10 report:** points correctness rests on a single
  write path plus an idempotency guard rather than a database constraint. `mongodb-memory-server`
  runs standalone with no replica set, so multi-document transactions are unavailable locally even
  if we wanted them.
- The Postgres doc is retained, not deleted. If the pilot surfaces real points-correctness bugs,
  reopen this ADR at Phase 3.

---

## ADR-002 — Channel taxonomy is the proposal's five

- **Date:** 2026-08-22
- **Status:** Accepted
- **Task:** P1-00 (implemented in P1-08)

### Context

`server/src/scripts/seed.js` currently seeds General, Lost & Found, Lendly, Opportunities, and
Campus Community. Proposal §4.1 and §9.1 specify lending, borrowing, lost, found, general.

The difference is not cosmetic. §6.2 measures resolved-versus-posted **per channel type**, and the
seeded set merges lost and found into one channel — which makes that metric unmeasurable for the
two types the proposal names separately.

### Decision

Canonical taxonomy is the proposal's five, with slugs `lending`, `borrowing`, `lost`, `found`,
`general`. Opportunities and Campus Community leave the seeded set.

### Consequences

Three call sites move together in P1-08:

| File | Change |
|---|---|
| `server/src/scripts/seed.js` | replace the `seedChannels` array |
| `server/src/tests/api.test.js` | the `beforeAll` seed block — count stays 5 and slug `general` survives, so only the names/slugs change |
| `README.md` | the "Campus Communication Channels" feature list |

- The seed remains idempotent (`findOne` by slug), so re-running is safe. It does **not** delete the
  old channels — P1-08 decides between `isActive: false` and removal.
- Dev messages in `data/db` attached to retired channel ids become orphaned. Acceptable; it is local
  dev state, not pilot data.

---

## ADR-003 — Points constants and the signup seed grant

- **Date:** 2026-08-22
- **Status:** Accepted
- **Task:** P1-00 (implemented in P1-07)

### Context

§5.1 requires that teaching award more than learning costs by a fixed configurable ratio, that
additional unique learners earn a bonus, and that all transactions be logged. §10 requires the bonus
be capped.

The proposal does not specify a **starting balance**. Without one, a new user has zero points and
cannot request a session — the learner side of the core loop is unreachable on day one, which would
sink the §6.1 completion rate for reasons unrelated to the software.

### Decision

| Constant | Value | Rationale |
|---|---|---|
| `TEACH_AWARD` | 10 | — |
| `LEARN_COST` | 5 | 2:1 ratio, satisfying §5.1 |
| `UNIQUE_LEARNER_BONUS` | 3 | first session with a given learner only |
| `UNIQUE_BONUS_CAP` | 30 | bonus stops accruing after 10 distinct learners |
| `SIGNUP_SEED_GRANT` | 20 | four sessions' worth of learning at `LEARN_COST` |

All five are read from config, not hardcoded at call sites, so they can be tuned mid-pilot without
redeploying logic.

### Consequences

- The economy inflates by design: each session mints 10 and burns 5. Acceptable at pilot scale, and
  §4.3 rules out elaborate sink mechanics. If balances trend toward meaningless during the pilot,
  say so in P3-10 rather than patching it late.
- The seed grant is written as a `PointsTransaction` like any other movement, so the ledger still
  sums correctly and the P2-08 audit view shows it.
- `UNIQUE_BONUS_CAP` must be enforced server-side in P2-08, not merely displayed.

---

## ADR-004 — `branch` replaces `department` on the user profile

- **Date:** 2026-08-22
- **Status:** Accepted
- **Task:** P1-03

### Context

The existing `User` schema carries `department`. Proposal §4.1 and §9.1 both call the field
**branch**. At an Indian engineering college these name the same thing, but the API contract and the
UI should use the word the proposal uses, and the §6.2 "unique mentee reach across branches"
reporting reads it.

### Decision

`branch` is the canonical field. `department` stays in the schema, marked deprecated, and is still
accepted as an input alias on registration — nothing writes it any more.

### Consequences

- Register and profile-update accept either key; `branch` wins when both are sent.
- `department` is not in either response serialiser, so it is invisible to clients.
- Pre-Phase-1 documents keep their `department` value and simply read back an empty `branch`. No
  migration script: the only data with the old field is disposable local dev state.
- The dead column can be dropped once the pilot is over. Left in place for now because removing a
  field is not free and buys nothing this phase.

---

## ADR-005 — Leaderboard ranks on points, and excludes accounts with no completed session

- **Date:** 2026-08-23
- **Status:** Accepted
- **Task:** P2-02

### Context

§4.1 asks for a leaderboard; §5.1 makes points the reputation signal and requires additional unique
learners earn a bonus. The Phase 2 exit criteria require the unique-mentee bonus to be **visible in
rank**.

Two problems with ranking naively on `pointsBalance`:

1. ADR-003 grants every new account `SIGNUP_SEED_GRANT = 20` on signup. A brand-new account that has
   never done anything therefore outranks a student who has *only learned* (20 − 5 = 15 after one
   session). A board whose top half is untouched seed grants is not a reputation signal.
2. Points alone hide *why* someone ranks where they do. The bonus is already inside `pointsBalance`,
   so it affects rank — but invisibly.

### Decision

**Eligibility.** A user appears on the leaderboard only once `sessionsTaught + sessionsTaken > 0`.
Both counters increment solely on `COMPLETED`, so the filter means "has completed at least one
session in either role".

**Ordering.** `pointsBalance` desc → `uniqueMenteeCount` desc → `sessionsTaught` desc → `createdAt`
asc. Ties share a rank (competition ranking: 1, 2, 2, 4).

**Visibility.** Every row carries `bonusPointsEarned` and `uniqueMentees` alongside `points`, so the
bonus contribution to a rank is legible rather than merely present.

**Caching.** One snapshot of the whole eligible board, recomputed at most every
`LEADERBOARD_CACHE_MS` (default 300 000 ms ≈ 5 minutes), capped at `LEADERBOARD_MAX_ROWS` (default
500). Pages are sliced from the snapshot, so paging costs nothing extra. The response states
`cached`, `generatedAt`, and `nextRefreshAt` — a stale number that admits its age is fine; one that
pretends to be live is not.

### Consequences

- A learner-only participant still appears, ranked below active mentors. That is the correct
  incentive under §5.1 and not a defect to patch.
- The cache is per process. With more than one API instance, two students can briefly see snapshots
  up to `LEADERBOARD_CACHE_MS` apart. Acceptable for a leaderboard; **P3-02** owns the
  horizontal-scale statement and should name this explicitly rather than leave it implied.
- Beyond `LEADERBOARD_MAX_ROWS` the board truncates. The caller's own rank is still resolved — from
  the snapshot when present, otherwise by a points-only count query, and the response flags which of
  the two answered so the tie-break difference is never silent.
- The eligibility filter is applied in the aggregation, not in the client, so an ineligible account
  cannot be revealed by paging.

---

## ADR-006 — Anti-gaming: diminishing returns per pair, plus a per-pair rate limit

- **Date:** 2026-08-23
- **Status:** Accepted
- **Task:** P2-08

### Context

§10 names points-gaming as a risk. Phase 1 shipped three defences: both-party confirmation, the
first-session-only unique-learner bonus, and a lifetime `UNIQUE_BONUS_CAP`. A gap survived all three.

Two students can still run unlimited sessions against each other, confirm each honestly, and each
collect the full `TEACH_AWARD` every time. Each session nets the pair `2 × 10 − 2 × 5 = +10` points
for zero additional mentorship reach. The bonus does not fire after the first, so the *bonus* is safe
— but the base award is not, and the leaderboard ranks on total points.

### Decision

Two server-side guards, both configurable, both enforced inside the existing atomic write paths.

**1. Diminishing returns on a repeat pair.** The teach award decays with the number of times this
teacher has already taught this learner, read from the directional counter on `PairStat`:

```
award = max( MIN_TEACH_AWARD, round( TEACH_AWARD × REPEAT_PAIR_DECAY ^ priorTeachesToThisLearner ) )
```

Defaults `REPEAT_PAIR_DECAY = 0.5`, `MIN_TEACH_AWARD = 2`: a pair yields 10, 5, 3, 2, 2, … The first
session with each new learner is always worth full value, so breadth stays strictly more profitable
than repetition. The decayed amount is written to the ledger row and to `session.pointsAwarded`, and
the row's note records which repeat it was — the audit trail explains the smaller number instead of
looking like a bug.

`LEARN_COST` does **not** decay. Cheapening repeat learning would reopen the same loop from the other
side.

**2. Per-pair rate limit at request time.** A new request is refused with **429** when the pair
already has `PAIR_SESSION_MAX_PER_WINDOW` sessions (default 3) whose `requestedAt` falls inside
`PAIR_SESSION_WINDOW_DAYS` (default 7), counting either direction and counting `REQUESTED`,
`ACCEPTED`, and `COMPLETED` alike.

Counting both directions is the point: a one-directional limit is trivially defeated by alternating
who teaches. Counting open requests too stops the limit being sidestepped by queueing.

### Consequences

- Rejected at request time, not at settlement. A learner finds out before a mentor invests time —
  the same principle as the Phase 1 affordability check.
- Two students who genuinely want a weekly tutoring relationship hit the limit at four sessions in
  seven days, and their fourth-and-later sessions are worth 2 points. This is a deliberate trade:
  §5.1 buys *breadth* of mentorship, and an honest pair loses only points, never the ability to meet.
  If pilot feedback says the ceiling bites real users, raise the constants — they are env-tunable
  precisely so that does not need a code change mid-pilot.
- `POINTS.TEACH_AWARD` is no longer the amount a teacher receives. Anything reading the award must
  read `session.pointsAwarded` or the ledger row, never the constant. The P1-10 assertions that
  assumed a flat award were updated in P2-10 rather than deleted.
- Both guards are proven by test in P2-10, and both are visible in the P2-08 admin audit view, which
  additionally surfaces reciprocal pairs by symmetric `sessionCount` so a ring is *observable* even
  where it is not blocked.

---

## ADR-007 — Public profile summaries are unauthenticated, and addressed by a handle

- **Date:** 2026-08-23
- **Status:** Accepted
- **Task:** P2-03

### Context

P2-03 requires a shareable profile summary that renders when pasted into LinkedIn, with open-graph
tags and a copy-link plus image export. Three constraints collide:

- A link only "renders on LinkedIn" if an **unauthenticated** crawler can fetch it. Every other route
  in the API requires a bearer token.
- The acceptance criteria name a `/p/:handle` page, and no handle field existed.
- Open-graph tags are read from server-rendered HTML. The client is a Vite SPA whose `index.html` is
  static, so tags added in React never reach a crawler.

### Decision

**A `handle` on `User`.** Lowercase, unique, `^[a-z0-9][a-z0-9-]{2,29}$`, auto-assigned at
registration by slugifying the name with a short random suffix on collision, and editable once via
`PATCH /users/me` (409 on a taken handle). Auto-assignment matters: a handle nobody has chosen still
has to exist, or the share feature is dead for every account created before this phase.

**One unauthenticated endpoint,** `GET /users/:idOrHandle/summary`, resolving either form. It is the
only public read in the API and returns a serialiser (`shareSummary`) that is *separately defined*
from `publicProfile` rather than derived from it — so a future field added to the authenticated
public shape cannot silently become world-readable. Email is absent; so is `skillsWanted` (what
someone wants to learn is not a credential and has no place on a share card).

**Open-graph tags are injected by Express.** A `/p/:handle` handler reads the built `index.html`,
substitutes real `og:*` and `twitter:*` tags, and returns it — registered before the SPA fallback so
the client still hydrates and renders the page normally. In local development, where no client build
exists, the route returns the summary JSON instead of pretending to serve a page.

### Consequences

- One route is public. It is rate-limited alongside auth, returns a fixed field list, and is asserted
  by test to leak neither `email`, `password`, `refreshToken`, nor `skillsWanted`. **P3-05** should
  re-check it during the security pass — it is the API's only unauthenticated read of user data.
- Handles are effectively permanent in practice: changing one breaks every link already shared. The
  API allows the change and the UI warns; it does not reserve the old handle.
- A user id also resolves, so a summary link works for an account whose handle is unset (only
  possible for rows created before this migration; new rows always have one).
- The OG injection depends on `client/dist/index.html` existing, which is true in the single-image
  staging deploy from P1-11 and false in local dev. Both paths are handled explicitly, so neither
  silently 404s.

---

## Open items

- ~~**P1-01 needs one fact I could not verify:** whether `server/.env` and `data/db/` are actually
  tracked by git.~~ **Resolved 2026-08-22:** there is no git repository at either
  `SoftwareEngProg/` or `universe/`. Nothing is tracked, so P1-01 has no `git rm --cached` step —
  it only has to get `.gitignore` right *before* the first commit.
  - **But the secrets did leak, via a different route:** `README.md` lines 87–88 printed the literal
    dev JWT secrets, byte-identical to the live `server/.env`. **Fixed in P1-01:** README now points
    at `.env.example` and shows how to generate secrets; both values rotated.
- **Auth rate limit is per IP, and a campus is behind NAT.** Found while building the P1-10 suite:
  the limiter was set to 30 requests per 15 minutes per IP, and every student on campus wifi can
  share one public address — so the pilot would lock itself out of login during any busy period, and
  the §6.2 uptime metric would record the outage as our fault. Raised the default to 300 and made it
  configurable, which is a mitigation, not a fix. **P3-05 owns the real fix:** throttle per account
  and per email, not per IP. Behaviour is covered by `src/tests/ratelimit.test.js`.
- `UNIVERSITY_EMAIL_DOMAIN` is empty in both `.env` and `.env.example`, so the college-email gating
  that §4.3 makes the foundation of the trust layer is currently inert. P3-05 owns this.
- **Email notifications are not wired up.** P2-07 lists email as optional, and sending it needs an SMTP
  transport plus a deliverable from-address on the college domain. Rather than ship a transport that
  silently drops mail, `notification.service.js` carries one documented seam (`EMAIL_ENABLED=true`
  logs what would be sent). The pilot therefore runs on in-app notifications only — **P3-10 must state
  this plainly** rather than let the phase table imply email shipped.
- **`useSocket` opened one connection per consumer.** Found while wiring the P2-07 notification bell,
  which lives in the page shell on every route: each page would have held two sockets open for the same
  user and delivered every notification twice. The hook now shares one reference-counted connection.
  Worth re-checking in P3-02, which owns the horizontal-scale audit.
- **The leaderboard snapshot is a per-process cache.** With more than one API instance, two students can
  see snapshots up to `LEADERBOARD_CACHE_MS` apart, and the snapshot truncates past
  `LEADERBOARD_MAX_ROWS`. Acceptable for a leaderboard; **P3-02 should name it explicitly** in the
  scale-out statement instead of leaving it implied.
- **`GET /users/:idOrHandle/summary` is the API's only unauthenticated read of user data** (ADR-007).
  Its field list is pinned by test, but **P3-05 should re-examine it** during the security pass — it is
  the one endpoint where a mistake is world-readable.

