# Phase 3 — Scale, Harden, Pilot (Weeks 7–9, indicative Oct 3 → Oct 24)

**Goal:** §7 scalability readiness, the §6.3 pilot, and the final report.

**Exit criteria**
- 20–30 pilot users across multiple branches and years onboarded; requested vs completed tracked
  against the ≥60% target.
- Uptime instrumented and ≥99% for login/posting/session-requests during peak campus hours.
- Index and pagination audit complete with before/after query numbers.
- Final report comparing measured metrics to targets, against the interview baseline.

| ID | Task | Owner | Depends on |
|---|---|---|---|
| P3-01 | Index + pagination audit with `explain()` evidence | SS | P2-06 |
| P3-02 | Stateless-API audit; Socket.IO scale-out or documented constraint | SK | — |
| P3-03 | Load smoke test at target concurrency, record p95 | RJ | P3-01 |
| P3-04 | Uptime monitoring + uptime log | SR | P1-11 |
| P3-05 | Security pass: college-email verification, headers, rate limits, deps | SS | — |
| P3-06 | Seed founding mentor cohort across branches | SK | P2-01 |
| P3-07 | Baseline interviews on current mentor-finding / lending behaviour | RJ | — |
| P3-08 | Pilot run, 20–30 users over the iteration window | all | P3-04, P3-06, P3-07 |
| P3-09 | Production deploy + rollback path | SS | P3-05 |
| P3-10 | Final report + demo; refresh README, API.md, docs | all | P3-08 |

### Acceptance criteria

**P3-01** — `explain()` before/after on channel messages, listings browse, and leaderboard.
Cursor pagination for messages (offset paging degrades as history grows). Numbers recorded in
`docs/SCALE.md` — §7 asks for pagination and indexing specifically.

**P3-02** — No in-process request state; confirm horizontal-scale safety. Either add the Socket.IO
Redis adapter or document the single-instance constraint explicitly. §7 names stateless API design
as a scalability commitment, so an honest documented limit beats an unstated one.

**P3-05** — College-email gating actually enforced (domain check, ideally + OTP) — §4.3 makes it the
foundation of the whole trust layer, so a bypass invalidates the premise. Plus `npm audit`,
verified secret rotation, header and rate-limit review.

**P3-06** — Founding cohort seeded *before* wider launch, per the §10 low-mentor-supply mitigation.
An empty marketplace produces a completion rate of zero regardless of code quality.

**P3-07** — **Must complete before P3-08 launches.** §6.3 compares pilot results against a
pre-launch interview baseline; once students are using UniVerse, that baseline is unrecoverable.

**P3-10** — Report states measured completion rate vs the ≥60% target, unique mentee reach, channel
resolution rate, mean clarity score, and measured uptime — including any target missed, stated
plainly with the number.

### Status log
| Date | Task | Status | Note |
|---|---|---|---|
| | | | |
