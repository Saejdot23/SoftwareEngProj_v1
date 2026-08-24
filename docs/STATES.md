# State machines — Session and ItemPost

> **Task P1-04.** Written *before* the flows it describes, because proposal §10 lists
> "evaluation measurement ambiguity" as a risk and instructs that session and channel-resolution
> states be defined before development begins. Every timestamp §6 needs to compute a metric is
> named here.

---

## 1. Session

A Session is one skill-exchange between a **teacher** and a **learner**. It is the unit the §6.1
primary metric counts.

### States

| State | Meaning | Terminal |
|---|---|---|
| `REQUESTED` | Learner has asked; teacher has not answered | no |
| `ACCEPTED` | Teacher agreed; the session is expected to happen | no |
| `COMPLETED` | Both parties confirmed it happened; points have settled | **yes** |
| `DECLINED` | Teacher refused the request | **yes** |
| `CANCELLED` | Either party withdrew before completion | **yes** |
| `EXPIRED` | Nobody acted before `expiresAt` | **yes** |

### Transitions

```
                    ┌──────────────► DECLINED        (teacher declines)
                    │
   ─► REQUESTED ────┼──────────────► CANCELLED       (learner withdraws)
          │         │
          │         └──────────────► EXPIRED         (expiresAt passed, no action)
          │
          ▼
      ACCEPTED ─────┬──────────────► CANCELLED       (either party withdraws)
                    │
                    ├──────────────► EXPIRED         (expiresAt passed, never confirmed)
                    │
                    └──► teacherConfirmed ∧ learnerConfirmed ──► COMPLETED
                                                                 (settles points)
```

Rules:

1. **Only the teacher** may `ACCEPT` or `DECLINE`, and only from `REQUESTED`.
2. **Either party** may `CANCEL`, from `REQUESTED` or `ACCEPTED`.
3. Confirmation is only accepted while `ACCEPTED`. Each party sets their own flag; neither can set
   the other's.
4. **`COMPLETED` requires both flags.** One party confirming can never reach `COMPLETED` — this is
   the §10 points-gaming mitigation and is asserted directly by test.
5. Terminal states never transition again.
6. Points move **only** on the `ACCEPTED → COMPLETED` edge. There is no deduction anywhere else,
   per §5.1.

### Timestamps

Every state change stamps its own field. Nothing is inferred from `updatedAt`.

| Field | Set when |
|---|---|
| `requestedAt` | row created |
| `acceptedAt` | → `ACCEPTED` |
| `declinedAt` | → `DECLINED` |
| `cancelledAt` | → `CANCELLED` |
| `teacherConfirmedAt` | teacher confirms |
| `learnerConfirmedAt` | learner confirms |
| `completedAt` | → `COMPLETED` |
| `expiresAt` | set at creation (request + 30 days) |
| `settledAt` | points settled — **the idempotency marker** |

§6.1 completion rate = `count(status = COMPLETED)` ÷ `count(requestedAt in window)`.

### Settlement and idempotency

MongoDB gives atomicity per document, not across documents (see ADR-001). The design leans on that
rather than pretending to have transactions:

1. **The gate.** One conditional update flips the session, matching on
   `{ status: ACCEPTED, teacherConfirmed: true, learnerConfirmed: true, settledAt: null }` and
   setting `status: COMPLETED, settledAt: now`. A single document update is atomic, so under
   concurrent double-confirm **exactly one caller matches**. Everyone else sees zero matched and
   returns the already-settled session. This is what makes a double-confirm pay once.
2. **Then the money moves**, each write atomic on its own document: debit learner, credit teacher,
   optional bonus, ledger rows, `PairStat`, counters.

Accepted limitation, to state plainly in the P3-10 report: a crash between step 1 and step 2 leaves
a `COMPLETED` session whose ledger rows are missing. It cannot double-pay, and it is detectable —
`settledAt != null` with no `PointsTransaction` rows for that session. A reconciliation script is
Phase 3 work if the pilot ever hits it.

### Balance floor

`pointsBalance` is an integer and never goes negative.

- **At request time** the learner must be able to afford `LEARN_COST`, else the request is rejected.
  Fail fast, clear error.
- **At settlement** the debit is one atomic pipeline update,
  `pointsBalance = max(0, pointsBalance - LEARN_COST)`, using the pre-image to compute the
  amount actually taken. If a concurrent settlement drained the balance in between, the learner is
  debited only what they had and the ledger row records that real amount — so `balanceAfter` always
  matches the account and the floor holds.

---

## 2. ItemPost

An ItemPost is a lending, borrowing, lost, or found post inside its channel. It is the unit the
§6.2 channel-activity metric counts.

### States

| State | Meaning | Terminal |
|---|---|---|
| `OPEN` | Live — item still offered, still wanted, still missing | no |
| `RESOLVED` | Lent out, borrowed, returned, or reunited with its owner | **yes** |

```
   ─► OPEN ──────► RESOLVED        (author or an admin marks it resolved)
```

Rules:

1. Only the **author** or an `ADMIN` may resolve a post.
2. `resolvedBy` records **who** resolved it, which is not always the author.
3. Resolution is one-way. Reopening is deliberately not modelled — a re-listed item is a new post,
   so the resolution count stays honest.

### Timestamps

| Field | Set when |
|---|---|
| `createdAt` | row created |
| `resolvedAt` | → `RESOLVED` |

§6.2 channel activity = `count(status = RESOLVED)` ÷ `count(created)`, grouped by `kind`.

### Why this ships in Phase 1

The metric itself is Phase 2 (P2-04). The **data collection** has to start now: a resolution rate
needs posts observed across the whole pilot window, and it cannot be reconstructed afterwards from
chat messages. Posting and resolving therefore land in P1-08.

---

## 3. Kind → channel mapping

`kind` is carried on both the channel (`itemKind`) and the post, so §6.2 can group by type without
inferring anything from a channel name.

| Channel slug | `itemKind` | Post kind |
|---|---|---|
| `lending` | `LENDING` | offering an item to lend |
| `borrowing` | `BORROWING` | requesting to borrow |
| `lost` | `LOST` | lost something |
| `found` | `FOUND` | found something |
| `general` | `null` | chat only — no item posts |
