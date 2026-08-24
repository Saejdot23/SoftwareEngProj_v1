# Phase 1 — Core Loop (Weeks 1–3, indicative Aug 22 → Sep 12)

**Goal:** Ship the §9.1 initial deliverable to staging, deployed by CI.

**Exit criteria**
- A student registers with a college email, sets branch + skills, browses listings, requests a
  session, both parties confirm, points move, and the transaction appears in an immutable log.
- Every push runs lint + backend tests; merges to `main` deploy to staging in one job.
- Session and item-post state machines are documented with every timestamp §6 needs.

| ID | Status | Task | Owner | Depends on |
|---|---|---|---|---|
| P1-00 | ☑ | Decision record: DB, channel taxonomy, points constants, seed grant | SS | — |
| P1-01 | ☑ | Repo hygiene: `git init`, `.gitignore` before first commit, scrub README secrets, rotate `.env` | SS | P1-00 |
| P1-02 | ☑ | CI pipeline (lint + test + build) | RJ | P1-01 |
| P1-03 | ☑ | Extend `User`: branch, skillsOffered[], skillsWanted[], pointsBalance, counters | SK | P1-00 |
| P1-04 | ☑ | State-machine spec (`docs/STATES.md`) — Session + ItemPost lifecycles | SK, SR | P1-00 |
| P1-05 | ☑ | `SkillListing` model + CRUD + paginated browse | SR | P1-03 |
| P1-06 | ☑ | Session request flow with both-party confirmation | SK | P1-04 |
| P1-07 | ☑ | Points engine + immutable `PointsTransaction` log + `PairStat` | SS | P1-06 |
| P1-08 | ☑ | Channel realignment + `ItemPost` with OPEN/RESOLVED | RJ | P1-04 |
| P1-09 | ☑ | Frontend: skills editor, Skill Swap browse, request modal, session inbox | SR, RJ | P1-05, P1-06 |
| P1-10 | ☑ | Test suite: auth, listings, state machine, points math | SK | P1-07 |
| P1-11 | ◐ | CD to staging + `/health` endpoint | SS | P1-02 |
| P1-12 | ☑ | Update `docs/API.md` for all new endpoints | RJ | P1-09 |

### Acceptance criteria

**P1-00** — `docs/DECISIONS.md` with one ADR per decision. Points constants named and defaulted:
`TEACH_AWARD=10`, `LEARN_COST=5` (the §5.1 configurable ratio), `UNIQUE_LEARNER_BONUS=3`,
`UNIQUE_BONUS_CAP` set, and a **signup seed grant** (suggest 20) — without it a new learner has
zero points and cannot transact at all, which the proposal doesn't address.

**P1-01** — No git repository exists yet at either `SoftwareEngProg/` or `universe/` (verified
2026-08-22), so there is nothing to untrack — the whole job is to get `.gitignore` right *before*
the first commit. It must cover `node_modules/`, `dist/`, `data/db/`, and `.env`. Note that
`data/db/` is not stray: `server/src/config/db.js` deliberately points `mongodb-memory-server` at a
fixed `dbPath` there so local data survives restarts. Ignore it; don't delete it or change that code.

Separately, **`README.md` lines 87–88 print the literal dev JWT secrets**, and they match the live
`server/.env` byte for byte. Replace both with placeholders, generate fresh secrets for `.env`, and
keep `.env.example` placeholder-only (it already is). Local-only today, a real leak the moment the
repo is published.

**P1-02** — `.github/workflows/ci.yml` runs on PR and `main`: install both packages, `oxlint` on
client, `vitest run` on server, `vite build`. Red build blocks merge. **Do this before feature
work** — §2 and §5.4 both make CI-early an explicit commitment.

**P1-03** — Indexes on `skillsOffered` and `skillsWanted` (Phase 2 recommendations read them).
`pointsBalance` is an integer, never a float.

**P1-04** — Session states: `REQUESTED → ACCEPTED → (teacherConfirmed ∧ learnerConfirmed) →
COMPLETED`, plus `DECLINED`, `CANCELLED`, `EXPIRED`. Timestamps: `requestedAt`, `acceptedAt`,
`teacherConfirmedAt`, `learnerConfirmedAt`, `completedAt`. ItemPost: `OPEN → RESOLVED` with
`resolvedAt`, `resolvedBy`. This closes the §10 "evaluation measurement ambiguity" risk, which
says define states *before* development — so it gates P1-05 through P1-08.

**P1-05** — `POST/GET/PATCH/DELETE /api/v1/listings`; paginated browse; `tags[]` array; mutations
owner-only; 403 on cross-user edits proven by test.

**P1-06** — Endpoints: request, accept, decline, confirm, cancel. A single party confirming
**cannot** reach COMPLETED — asserted by test.

**P1-07** — `PointsTransaction` rows are append-only (no update/delete path). Award + deduct +
balance update happen in one code path with an idempotency guard, so a double-confirm never pays
twice. Bonus fires only on a *first* session with a given learner, read from `PairStat`, and is
capped. No deduction exists outside a COMPLETED session.

**P1-08** — Seed script is idempotent and produces the taxonomy chosen in P1-00. `ItemPost` gets a
"Mark resolved" endpoint. **Ship this in Phase 1 even though the metric lands in Phase 2** — the
§6.2 resolution rate needs data collected across the whole pilot and cannot be retrofitted later.

**P1-10** — Coverage includes: single-party completion rejected, double-confirm awards once, ratio
respected, bonus capped, balance never negative.

**P1-11** — Atlas URI from CI secrets, not committed. `/health` returns 200 with DB status.
Deploy is one pipeline job or one command (§9.1).

### Status log
| Date | Task | Status | Note |
|---|---|---|---|
| 2026-08-22 | P1-00 | ☑ | `docs/DECISIONS.md` with ADR-001 (stay on MongoDB), ADR-002 (proposal's five channels), ADR-003 (points constants, `SIGNUP_SEED_GRANT=20`, `UNIQUE_BONUS_CAP=30`). Postgres proposal moved to `docs/future/skillswap/` and marked superseded. |
| 2026-08-22 | P1-01 | ☑ | No repo existed, so nothing needed untracking. `.gitignore` written before the first commit. README was printing the live JWT secrets — replaced with generation instructions, both secrets rotated. |
| 2026-08-22 | P1-02 | ☑ | `ci.yml`: server tests + client lint + build, on PR and `main`. Test runs switched to an ephemeral `MongoMemoryServer` — the old fixed `dbPath` pointed at gitignored `data/db`, which no CI runner would have. |
| 2026-08-22 | P1-04 | ☑ | `docs/STATES.md`. Settlement contract written down explicitly, including the accepted crash-window limitation to report in P3-10. |
| 2026-08-22 | P1-03 | ☑ | ADR-004 added: `branch` is canonical, `department` deprecated but still accepted as an input alias. |
| 2026-08-22 | P1-05 | ☑ | Soft delete rather than hard, so completed sessions keep a resolvable `listingId`. Search term is regex-escaped. |
| 2026-08-22 | P1-06 | ☑ | Every transition is a conditional update matched on the expected status, so concurrent calls cannot both apply. |
| 2026-08-22 | P1-07 | ☑ | Settlement gated by one conditional update on `settledAt: null`. Ledger mutation blocked at the model layer. Bonus cap enforced inside the match, not an if-statement. Debit floored at zero via an atomic pipeline update using the pre-image. |
| 2026-08-22 | P1-08 | ☑ | Retired channels deactivated, not deleted, so their history survives. `kind` is read from the channel so a post cannot be mislabelled. |
| 2026-08-22 | P1-09 | ☑ | Skill Swap browse, listing form, request modal, session inbox, skills editor, profile with ledger table, item-post panel. Points cost is read from `GET /config` rather than hardcoded. |
| 2026-08-22 | P1-10 | ☑ | 80 tests across 6 files. Found and fixed a real defect: the auth rate limit was 30/15min **per IP**, and a campus behind NAT shares one address — the pilot would have locked itself out. |
| 2026-08-22 | P1-12 | ☑ | `docs/API.md` rewritten for every endpoint; README rewritten to match what exists. |
| 2026-08-22 | P1-11 | ◐ | `/health` done. Dockerfile (API + client in one image), `deploy-staging.yml` gated on CI success, GHCR publish, post-deploy smoke test, `docs/DEPLOY.md`. **Blocked on a hosting choice** — needs `STAGING_DEPLOY_HOOK_URL` and `STAGING_BASE_URL`. Also fixed the dev DB writing to an implicit `test` database; now pinned to `universe`, and the server seeds channels on boot so a fresh clone works. |
