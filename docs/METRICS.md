# Metrics — definitions and formulas

> **Task P2-04.** Written *before* the metrics engine, because §10 lists "evaluation measurement
> ambiguity" as a risk and P1-04 already fixed the timestamps these formulas read. Every number
> below traces to a stamped field on a document — nothing is counted by hand, and nothing is
> inferred from `updatedAt`.
>
> Implementation: `server/src/services/metrics.service.js`, exposed at `GET /api/v1/admin/metrics`.
> The endpoint returns a `sources` block naming the timestamp behind each figure, so a reader can
> check the arithmetic against the database.

---

## 0. The window, and why cohorts matter

Every request takes an optional window: `?from=<ISO date>&to=<ISO date>`. Omit both for all-time.
`from` is inclusive, `to` is exclusive.

A metric has to decide **which timestamp the window applies to**, and the choice changes the answer.
Two framings:

- **Cohort framing** — pick the population by its *creation* stamp, then ask how much of that
  population reached the outcome. `requestedAt ∈ window`, then count how many of those completed.
- **Activity framing** — pick events by their *outcome* stamp. `completedAt ∈ window`.

**Completion rate uses the cohort framing.** This is not a stylistic choice. Under activity framing
the numerator can include a session requested *before* the window and completed inside it, while the
denominator cannot — so the rate can exceed 100%. A number that can print 130% is not a number the
§6.1 target can be judged against.

Both figures are reported. The rate is cohort-based; `completedInWindow` is reported separately and
labelled as an activity count, never as the rate's numerator.

A consequence to state plainly when reporting: a cohort whose window ends recently is still
*settling*. Sessions requested two days before `to` have had two days to complete, not thirty. For
the P3-08 pilot, quote the rate over a window that closed at least a week before the report date, or
say which part of the tail is still open.

---

## 1. Primary metric — session completion rate (§6.1, target ≥ 60%)

```
denominator = count(Session : requestedAt ∈ window)
numerator   = count(Session : requestedAt ∈ window ∧ status = COMPLETED)

completionRate = numerator / denominator          (null when denominator = 0)
```

| Reads | From |
|---|---|
| `requestedAt` | stamped on row creation (P1-04) |
| `status` = `COMPLETED` | set only by the settlement gate in `points.service.js` |

`null` rather than `0` on an empty window: zero requests is *no measurement*, and reporting 0% for it
would understate the platform in exactly the period where nothing had launched yet.

Because `COMPLETED` is reachable only through both-party confirmation (docs/STATES.md §1 rule 4), the
numerator cannot be inflated by one enthusiastic party.

### Supporting funnel, same cohort

```
acceptanceRate  = count(acceptedAt ≠ null) / denominator
declineRate     = count(status = DECLINED) / denominator
cancelRate      = count(status = CANCELLED) / denominator
expiryRate      = count(status = EXPIRED)   / denominator
```

Plus the failure mode P2-07 exists to prevent:

```
halfConfirmed = count(status = ACCEPTED ∧ exactly one of
                      {teacherConfirmed, learnerConfirmed} is true)
```

A session that was taught and never settled because one party never came back is a *lost* completion.
If `halfConfirmed` is large, the completion rate is understating real activity and the fix is
notification pressure, not a code change to the metric.

### Latency, from the same timestamps

```
medianHoursToAccept   = median(acceptedAt  − requestedAt)   over accepted sessions in cohort
medianHoursToComplete = median(completedAt − requestedAt)   over completed sessions in cohort
```

Medians, not means — one session accepted after three weeks would drag a mean into meaninglessness at
pilot volume. Computed in application code from a projection of the two stamps; at pilot scale
(tens to low thousands of rows) that is cheaper and far more legible than an aggregation-pipeline
percentile.

---

## 2. Unique mentee reach (§6.2)

> "Mean distinct learners per active mentor."

```
active mentor = user with ≥ 1 COMPLETED session as teacher, completedAt ∈ window
reach(m)      = |distinct learnerId over m's COMPLETED sessions in window|

uniqueMenteeReach = mean( reach(m) ) over active mentors        (null when no active mentors)
```

**This one uses activity framing (`completedAt`), deliberately.** The metric measures teaching
*delivered*, not requests *made*, so the population is sessions that actually happened. The
divergence from §1 is intentional and is the reason each metric names its own timestamp in the
`sources` block.

`reach` counts **distinct** learners, so five sessions with one learner is a reach of 1. That is the
same property the unique-learner bonus pays for (§5.1) and the same property P2-08's diminishing
returns protect: breadth of mentorship, not repetition with a friend.

### Across branches (ADR-004)

```
branchReach(m)  = |distinct non-empty learner.branch over m's COMPLETED sessions in window|
meanBranchReach = mean( branchReach(m) ) over active mentors
```

§6.2 asks for reach *across branches*, and ADR-004 made `branch` the canonical field for exactly
this reporting. Empty branches are excluded from the distinct count rather than counted as a branch
named "" — a mentor who reached three students who all left the field blank has a branch reach of 0,
which is honest, not a bug.

Also reported: `activeMentors`, `activeLearners`, `totalCompletedSessions`, and the raw
`distinctPairs`, so the mean can be recomputed by hand from the components.

---

## 3. Channel activity — resolution rate per type (§6.2)

```
per kind k ∈ {LENDING, BORROWING, LOST, FOUND}:
    posted(k)   = count(ItemPost : createdAt ∈ window ∧ kind = k)
    resolved(k) = count(ItemPost : createdAt ∈ window ∧ kind = k ∧ status = RESOLVED)
    rate(k)     = resolved(k) / posted(k)                    (null when posted(k) = 0)

overall = Σ resolved(k) / Σ posted(k)
```

Cohort framing again, on `createdAt` — same reasoning as §1.

`kind` is copied onto the post from its channel at creation and never from the request body
(`item.controller.js`), which is what makes a per-type rate trustworthy: a post cannot be filed under
a category its channel does not collect. This is why ADR-002 split `lost` and `found` into separate
channels — the merged "Lost & Found" channel the original seed shipped would have made two of these
four rates unmeasurable.

`general` has `itemKind: null` and takes no item posts, so it never appears here.

---

## 4. Clarity score (§6.2)

```
clarityScore = mean(clarity) over SessionFeedback : createdAt ∈ window
             ∈ [1, 5], null when no feedback in window
```

One row per completed session, submitted by the **learner** about the **teacher** — clarity of
explanation is a property of the teaching, so only the party who received it rates it. Feedback is
immutable once submitted and capped at one row per session by a unique index, so the mean cannot be
moved by resubmission.

Also reported: `responseCount`, `responseRate = responseCount / completedInWindow`, and the full
1–5 `distribution`. A mean of 4.5 from two responses out of ninety completed sessions is not the same
finding as a mean of 4.5 from seventy, and the report must not let those look alike.

Per-mentor means are denormalised onto the user (`clarityScoreSum` / `clarityScoreCount`) so the
leaderboard and profile can show a mentor's average without an aggregation per request. The
denormalised pair is safe precisely because feedback rows are append-only and one-per-session — there
is no edit path for the sum to drift away from.

---

## 5. Uptime (§6.2) — **not computed here**

Uptime is not derivable from application data. Whether login, posting, and session requests were
reachable during peak campus hours is a property of the *host*, observed from outside by polling
`/health`; a database that was unreachable records nothing about having been unreachable.

`GET /admin/metrics` therefore returns:

```json
"uptime": { "value": null, "reason": "Not derivable from application data — external probe required", "owner": "P3-04" }
```

Reporting a self-measured 100% here would be worse than reporting nothing. **P3-04** owns the
external probe and the uptime log; **P3-10** quotes the measured figure against the ≥99% target.

---

## 6. Points economy (§5.1, supporting §10)

Summed straight from the immutable ledger, over `PointsTransaction.createdAt ∈ window`:

```
minted = Σ amount  where amount > 0
burned = Σ |amount| where amount < 0
net    = minted − burned
```

Broken out by type (`SIGNUP_GRANT`, `TEACH_AWARD`, `LEARN_COST`, `UNIQUE_LEARNER_BONUS`).

ADR-003 accepted that the economy inflates by design — each session mints `TEACH_AWARD` and burns
`LEARN_COST`, and the seed grant mints on every signup. This block is how that inflation gets
*quantified* rather than merely acknowledged: if `net` grows much faster than `activeMentors`, points
are trending toward meaningless and P3-10 says so with the number.

---

## 7. Integrity checks (P2-08)

Not §6 metrics — operational assertions, reported alongside so a grader can see they were checked
rather than assumed.

| Check | Passes when |
|---|---|
| `ledgerReconciles` | every user's `pointsBalance` equals the sum of their ledger rows |
| `orphanSettlements` | no session with `settledAt ≠ null` has zero ledger rows (the accepted crash window in docs/STATES.md §1) |
| `bonusCapRespected` | no user's `bonusPointsEarned` exceeds `UNIQUE_BONUS_CAP` |
| `negativeBalances` | no user's `pointsBalance` is below zero |

Each returns a count of offenders and, where useful, their ids. A non-zero count is a real defect, not
a rounding artefact.

---

## 8. Reading the endpoint

`GET /api/v1/admin/metrics?from=…&to=…` · **ADMIN only** (403 otherwise).

```
{
  "window":    { "from": …, "to": …, "allTime": bool },
  "primary":   { "completionRate": …, "target": 0.6, "meetsTarget": bool, … },
  "secondary": { "uniqueMenteeReach": …, "channelActivity": …, "clarityScore": …, "uptime": … },
  "economy":   { … },
  "integrity": { … },
  "sources":   { "<metric>": "<timestamp field it reads>" }
}
```

Rates are unit fractions in `[0, 1]`, not percentages — one representation, converted at the display
edge only. `null` always means *not measurable in this window*, never zero.
