# UniVerse API

All endpoints are prefixed with `/api/v1` unless stated otherwise. Section references (§) point at
`projectProposal.pdf`.

**Auth:** send `Authorization: Bearer <accessToken>`. Access tokens last 15 minutes; refresh tokens
last 7 days and are stored server-side so logout genuinely revokes a session.

**Errors** are uniform:

```json
{ "success": false, "message": "Validation failed", "errors": [{ "field": "title", "message": "Title must be at least 3 characters" }] }
```

| Status | Meaning |
|---|---|
| 400 | validation failed, or an illegal state transition |
| 401 | missing / expired / invalid access token |
| 403 | authenticated but not allowed (not the owner, not a party to the session, not an admin) |
| 404 | not found, or soft-deleted |
| 409 | conflicts with existing state (duplicate open request, taken handle, session already rated) |
| 429 | auth rate limit (`AUTH_RATE_LIMIT_MAX`), or the per-pair session limit (ADR-006) |
| 503 | `/health` only: database unreachable |

---

## Contents

- [Health](#health)
- [Config](#config)
- [Authentication](#authentication)
- [Users and profile](#users-and-profile)
- [Public profile summary](#public-profile-summary)
- [Skill listings](#skill-listings)
- [Recommendations](#recommendations)
- [Sessions](#sessions)
- [Clarity feedback](#clarity-feedback)
- [Leaderboard](#leaderboard)
- [Notifications](#notifications)
- [Channels and messages](#channels-and-messages)
- [Item posts](#item-posts)
- [Admin](#admin)

---

## Health

### `GET /health`

**Not** under `/api/v1`. Unauthenticated. The probe for the container healthcheck and for §6.2
uptime measurement.

```json
{ "success": true, "status": "ok", "db": "connected", "uptimeSeconds": 412, "timestamp": "2026-08-22T13:30:05.454Z" }
```

Returns **503** with `"status": "degraded"` when MongoDB is unreachable. A 200 here means login,
posting, and session requests can actually work — which is what the uptime metric is about.

---

## Config

### `GET /config` · auth required

The points economy constants (ADR-003) and the anti-gaming guards (ADR-006), so
clients quote real costs and can explain a refusal in the rule's own terms instead
of hardcoding literals that drift when the values are tuned mid-pilot.

```json
{
  "success": true,
  "points": {
    "teachAward": 10, "learnCost": 5, "uniqueLearnerBonus": 3,
    "uniqueBonusCap": 30, "signupSeedGrant": 20
  },
  "guards": {
    "repeatPairDecay": 0.5, "minTeachAward": 2,
    "pairSessionWindowDays": 7, "pairSessionMaxPerWindow": 3
  }
}
```

`teachAward` is the **base** award. What a teacher actually receives decays on
repeat sessions with the same learner — read `session.pointsAwarded` or the ledger
row, never the constant.

---

## Authentication

### `POST /auth/register`

| Field | Required | Notes |
|---|---|---|
| `name` | yes | |
| `email` | yes | Must end in `UNIVERSITY_EMAIL_DOMAIN` when that is configured (§4.3) |
| `password` | yes | min 6 characters |
| `branch` | no | Proposal §4.1 field name |
| `department` | no | Deprecated alias for `branch` (ADR-004); `branch` wins if both are sent |
| `university`, `year` | no | `year` is 1–5 |
| `skillsOffered`, `skillsWanted` | no | Up to 20 tags each, normalised to trimmed lowercase |

**201** returns the user, an access token, and a refresh token. The account is credited
`SIGNUP_SEED_GRANT` points, written to the ledger as a `SIGNUP_GRANT` row — without it a new learner
could not afford a session on day one. A public `handle` is assigned at the same time (ADR-007) by
slugifying the name, with a numeric suffix on collision.

```json
{
  "success": true,
  "message": "Registration successful",
  "user": {
    "id": "…", "name": "Alex Mercer", "handle": "alex-mercer", "email": "alex@university.edu",
    "branch": "Computer Science", "year": 3, "role": "USER",
    "skillsOffered": ["python"], "skillsWanted": ["guitar"],
    "pointsBalance": 20, "sessionsTaught": 0, "sessionsTaken": 0, "uniqueMenteeCount": 0,
    "bonusPointsEarned": 0, "clarityScore": null, "clarityRatings": 0
  },
  "accessToken": "eyJ…", "refreshToken": "eyJ…"
}
```

**400** on a duplicate email, a failed domain check, or validation failure.

### `POST /auth/login`

Body `{ email, password }`. **200** returns the same shape as register. **401** on bad credentials —
deliberately not distinguishing unknown-email from wrong-password.

### `POST /auth/refresh`

Body `{ refreshToken }`. **200** returns a new `accessToken` and a rotated `refreshToken`. **401** if
the token is unknown or revoked.

### `POST /auth/logout`

Body `{ refreshToken }`. Always **200**. Clears the stored token, so the session cannot be refreshed
again.

---

## Users and profile

### `GET /users/me` · auth required

The caller's full profile, including balance and counters.

### `PATCH /users/me` · auth required

Editable: `name`, `handle`, `avatar`, `university`, `branch`, `year`, `skillsOffered`,
`skillsWanted`.

Anything else in the body is **ignored** — `role`, `pointsBalance`, and every counter are not
writable here. Points move only through the engine.

```json
{ "branch": "Electronics", "skillsOffered": ["Python", " Guitar "] }
```

Tags come back normalised: `["python", "guitar"]`. **400** if no editable field is supplied.

`handle` is the public share address (ADR-007): 3–30 characters, `^[a-z0-9][a-z0-9-]{2,29}$`.
**409** if it is already taken or reserved. Changing it breaks links already shared — the old
address is not kept.

### `GET /users/me/points` · auth required

Paginated ledger history — the §5.1 auditability surface.

Query: `page` (1), `limit` (30, max 100).

```json
{
  "success": true, "page": 1, "limit": 30, "totalPages": 1, "totalTransactions": 3, "balance": 33,
  "transactions": [
    {
      "_id": "…", "type": "UNIQUE_LEARNER_BONUS", "amount": 3, "balanceAfter": 33,
      "note": "First session teaching this learner",
      "sessionId": { "_id": "…", "skill": "Intro to Python", "status": "COMPLETED", "pairSessionIndex": 1 },
      "createdAt": "2026-08-22T…"
    }
  ]
}
```

Types: `SIGNUP_GRANT`, `TEACH_AWARD`, `LEARN_COST`, `UNIQUE_LEARNER_BONUS`. Amounts are signed
integers. Rows are immutable — there is no endpoint to edit or delete one, and the model refuses
mutation even from server code.

A `TEACH_AWARD` below `teachAward` is a repeat session with the same learner (ADR-006); the row's
`note` says which repeat it was and what it was reduced from.

### `GET /users/:userId` · auth required

Another student's public profile. **Never includes email** — §4.3 restricts signup to verified
college addresses, which is not the same as publishing them.

```json
{ "success": true, "user": { "id": "…", "name": "…", "handle": "…", "branch": "…", "year": 3, "skillsOffered": ["python"], "pointsBalance": 33, "sessionsTaught": 1, "uniqueMenteeCount": 1, "clarityScore": 4.5, "clarityRatings": 2 } }
```

`clarityScore` is `null` — not `0` — for a mentor nobody has rated. Zero is not on the 1–5 scale and
would read as the worst possible score.

### `GET /users/:userId/feedback` · auth required

A mentor's clarity ratings, newest first. Query: `page`, `limit`.

```json
{
  "success": true, "totalRatings": 2, "clarityScore": 4.5,
  "ratings": [ { "id": "…", "clarity": 5, "comment": "Clear and patient", "skill": "python", "createdAt": "…" } ]
}
```

**Comments carry no rater identity.** A learner should not have to weigh candour against being
identified to the person they may want to ask for another session.

---

## Public profile summary

The one **unauthenticated** read in the API (P2-03, ADR-007). It exists because a link that renders
when pasted into LinkedIn is one an anonymous crawler can fetch.

### `GET /users/:idOrHandle/summary` · **no auth**

Resolves either a 24-hex object id or a handle.

```json
{
  "success": true,
  "summary": {
    "id": "…", "handle": "priya-sharma", "name": "Priya Sharma",
    "avatar": "", "branch": "Computer Science", "year": 4,
    "skillsOffered": ["python", "data structures"],
    "points": 33, "sessionsTaught": 1, "sessionsTaken": 0, "uniqueMentees": 1,
    "clarityScore": 4.5, "clarityRatings": 2,
    "rank": 1, "rankOf": 12, "memberSince": "2026-08-22T…"
  },
  "rankApproximate": false
}
```

**404** on an unknown handle. **400** if the address could be neither an id nor a handle.

The response shape is written out field by field rather than derived from the signed-in public
profile, so a field added there can never become world-readable as a side effect. Absent by design,
and asserted by test: `email`, `skillsWanted`, `university`, `role`, and every token.

`rank` is `null` for a student with no completed sessions — a profile with nothing on it is a normal
thing to share, it simply has no rank yet. `rankApproximate` is `true` only for a student outside the
cached snapshot, where rank falls back to a points-only count.

### `GET /p/:handle` · **no auth**, not under `/api/v1`

The human-facing page. In staging this returns the built client HTML with real `og:*` and `twitter:*`
tags substituted into the head, so a pasted link previews properly; the SPA then hydrates and renders
the profile. Where no client build exists (local development, and under test) it returns the summary
plus the tags it would have injected, so the endpoint stays exercisable:

```json
{ "success": true, "note": "No client build to inject into…", "summary": { … }, "openGraph": { "title": "Priya Sharma on UniVerse", "description": "Computer Science · taught 1 session · mentored 1 student · 4.5/5 clarity — on UniVerse.", "url": "https://…/p/priya-sharma" }, "tags": [ "<meta property=\"og:title\" …>" ] }
```

An unknown handle falls through to the SPA rather than hard-404ing the page, so a stale link still
lands somewhere usable.

---

## Skill listings

A listing is a skill someone offers to teach — the Skill Swap marketplace (§4.1). All routes require
auth.

### `POST /listings`

| Field | Required | Notes |
|---|---|---|
| `title` | yes | 3–120 characters |
| `description` | no | up to 2000 |
| `tags` | no | up to 20, normalised lowercase — the recommendation join key (P2-01) |
| `mode` | no | `ONLINE` · `IN_PERSON` · `EITHER` (default) |

**201** returns the listing with `ownerId` populated as a public profile. The owner is taken from the
token, never from the body.

### `GET /listings`

Query: `page` (1), `limit` (20, max 100), `q`, `tag`, `mode`, `sort`, `mine=true`.

| Param | Notes |
|---|---|
| `q` | Searched against the `listing_search` text index over title, tags and description, weighted 10 / 5 / 1 (P2-06) |
| `tag` | One tag, or a comma-separated set matched as **any of** — a learner picking `python,guitar` is describing interests, not demanding both |
| `mode` | `ONLINE` · `IN_PERSON` · `EITHER` |
| `sort` | `recent` (default) or `relevance`; relevance only differs when `q` is present |
| `mine` | scopes to the caller's own listings |

```json
{ "success": true, "page": 1, "limit": 20, "totalPages": 1, "totalListings": 2, "search": "text", "listings": [ … ] }
```

`search` reports which strategy answered, so a surprising result set is explainable:

| Value | Meaning |
|---|---|
| `none` | no `q` given |
| `text` | the indexed term search |
| `substring` | the text search found nothing, so it was retried as an escaped substring match — a word index cannot match the prefix `pyth`, and students type prefixes |
| `text-unavailable` / `substring-fallback` | the text index was unavailable (e.g. still building) and the substring path answered instead |

Substring input is regex-escaped, so metacharacters are treated as literal text. Newest first unless
sorting by relevance. Only active listings appear.

### `GET /listings/:listingId`

**404** if missing or soft-deleted.

### `PATCH /listings/:listingId`

Owner only — **403** otherwise. Any of `title`, `description`, `tags`, `mode`. **400** if the body is
empty.

### `DELETE /listings/:listingId`

Owner only — **403** otherwise. **Soft delete:** the row survives with `isActive: false`, because
completed sessions reference `listingId` and the §6.1 metric still has to count them. The listing
disappears from browse and from direct reads.

---

## Recommendations

### `GET /listings/recommended` · auth required

Tag-overlap recommendations (P2-01):

```
score = | user.skillsWanted ∩ listing.tags |
```

Ties break on recency, then `_id` so paging is stable. The caller's own listings are excluded.

A plain heuristic and deliberately nothing more — §5.2 explicitly disclaims personalisation and §4.3
rules out ML matching. It also means a student can predict *why* something was recommended: editing
their want-list moves the result in an obvious direction.

Query: `page`, `limit`.

```json
{
  "success": true, "page": 1, "limit": 20, "totalPages": 1, "totalListings": 3,
  "basis": "overlap",
  "skillsWanted": ["python", "guitar"],
  "listings": [ { "_id": "…", "title": "…", "matchScore": 2, "matchedTags": ["python", "guitar"], "ownerId": { … } } ]
}
```

`basis` says how the list was built, and the client must surface it — a fallback presented as a ranked
match reads as a bad recommendation:

| `basis` | When | Extra |
|---|---|---|
| `overlap` | a real ranked match | `skillsWanted` |
| `recent` | the caller has no want-list, **or** nobody teaches any of it yet | `reason` explaining which |

The second fallback matters: showing an empty page to a learner whose goals nobody teaches would be
accurate and useless — it is the §10 low-mentor-supply risk in miniature.

---

## Sessions

One skill exchange between a teacher and a learner — the unit the §6.1 primary metric counts. Full
state machine in [`STATES.md`](STATES.md). All routes require auth, and all are restricted to the two
parties.

**States:** `REQUESTED` → `ACCEPTED` → `COMPLETED`, plus terminal `DECLINED`, `CANCELLED`, `EXPIRED`.

### `POST /sessions`

The learner asks. Either form works:

```json
{ "listingId": "…", "message": "Free on Thursday?" }
{ "teacherId": "…", "skill": "python", "message": "…" }
```

With a `listingId`, teacher and skill are taken from the listing. Without one, `skill` is required.

**400** if you request from yourself, or your balance is below `learnCost`. Affordability is checked
here so the learner finds out *before* a mentor invests time — but nothing is deducted until
completion, per §5.1.

**409** if you already have a `REQUESTED` or `ACCEPTED` session with that teacher for that skill.

**429** if you and that student already have `pairSessionMaxPerWindow` sessions inside
`pairSessionWindowDays` (ADR-006). Counted in **both** directions and including open requests, so
alternating who teaches or queueing requests does not get around it. The message names the date a slot
frees up.

**201** returns the session with `status: "REQUESTED"`, `requestedAt`, and `expiresAt` (+30 days). The
teacher is notified (P2-07).

### `GET /sessions`

Query: `role` (`all` · `teacher` · `learner`), `status`, `page`, `limit`.

`role=teacher` is "requests to me"; `role=learner` is "requests I made".

### `GET /sessions/:sessionId`

**403** if you are not a party to it.

### State transitions

| Endpoint | Who | From | To |
|---|---|---|---|
| `POST /sessions/:id/accept` | teacher only | `REQUESTED` | `ACCEPTED` |
| `POST /sessions/:id/decline` | teacher only | `REQUESTED` | `DECLINED` |
| `POST /sessions/:id/cancel` | either party | `REQUESTED`, `ACCEPTED` | `CANCELLED` |
| `POST /sessions/:id/confirm` | either party | `ACCEPTED` | `ACCEPTED` or `COMPLETED` |

All take no body. **403** for the wrong party, **400** from a state that does not allow it (the
message names the current state). Transitions are conditional updates, so two concurrent calls cannot
both apply.

### `POST /sessions/:sessionId/confirm`

Records **only the caller's own** confirmation. Completion requires both.

```json
{ "success": true, "settled": false, "message": "Your confirmation is recorded. Waiting for the other party.", "session": { … } }
```

When the second party confirms, points settle in the same request:

```json
{ "success": true, "settled": true, "message": "Session completed — points settled", "session": { "status": "COMPLETED", "completedAt": "…", "settledAt": "…", "pointsAwarded": 13, "pointsDeducted": 5, "bonusApplied": true, "pairSessionIndex": 1 } }
```

On completion:

- teacher gains the award for this pairing, plus `UNIQUE_LEARNER_BONUS` if this is their **first**
  session with this learner and they are under `UNIQUE_BONUS_CAP`
- learner is debited `LEARN_COST`, floored at zero so a balance never goes negative
- counters and pair stats update; every movement writes a ledger row

**The award decays on repeat sessions with the same learner** (ADR-006):
`max(minTeachAward, round(teachAward × repeatPairDecay ^ priorSessions))` — 10, 5, 3, 2, … with the
defaults. `pairSessionIndex` records which repeat it was, so `pointsAwarded` being below `teachAward`
is explainable from the record. `LEARN_COST` does not decay; cheapening repeat learning would reopen
the same loop from the other side.

**Idempotent.** Confirming repeatedly — or both parties confirming simultaneously — pays exactly
once; a single conditional update is the settlement gate. Confirming an already-completed session
returns **200** with `settled: false`.

Notifications (P2-07): the other party gets `CONFIRM_NEEDED` on the first confirmation, and both get
`SESSION_COMPLETED` on settlement.

---

## Clarity feedback

The §6.2 clarity score (P2-05). One 1–5 rating per completed session, submitted by the **learner**
about the **teacher** — clarity of explanation is a property of the teaching, so the party who
received it is the one positioned to score it.

### `POST /sessions/:sessionId/feedback` · auth required

Body `{ "clarity": 1-5, "comment": "optional, up to 1000 chars" }`.

**201** on success. The teacher is notified.

| Status | When |
|---|---|
| 400 | `clarity` missing, fractional, or outside 1–5; or the session is not `COMPLETED` |
| 403 | you are not a party — or you are the **teacher** (only the learner rates) |
| 404 | unknown session |
| 409 | already rated; a rating cannot be changed or withdrawn |

The one-per-session rule is held by a unique index, not a pre-check, so a race cannot produce two
rows. Feedback is append-only at the model layer for the same reason the ledger is: a mean computed
from rows that can be rewritten afterwards is not a measurement.

### `GET /sessions/:sessionId/feedback` · auth required

Either party may read it — the learner to see what they submitted, the teacher to see how they were
rated. **403** for anyone else. Returns `{ "success": true, "feedback": null }` rather than 404 when
nothing has been submitted.

---

## Leaderboard

### `GET /leaderboard` · auth required

The reputation board (P2-02, ADR-005). Query: `page`, `limit` (20, max 100).

```json
{
  "success": true,
  "ranking": {
    "orderedBy": ["points", "uniqueMentees", "sessionsTaught", "memberSince"],
    "eligibility": "At least one completed session, in either role (ADR-005).",
    "note": "Ties share a rank. …"
  },
  "page": 1, "limit": 20, "totalPages": 1,
  "totalRanked": 12, "snapshotRows": 12, "truncated": false,
  "generatedAt": "2026-08-23T…", "cached": true, "nextRefreshAt": "2026-08-23T…",
  "rows": [
    { "rank": 1, "id": "…", "name": "…", "handle": "…", "branch": "…", "year": 4,
      "points": 33, "sessionsTaught": 1, "sessionsTaken": 0, "uniqueMentees": 1,
      "bonusPoints": 3, "clarityScore": 4.5, "clarityRatings": 2 }
  ],
  "you": { "rank": 4, "ranked": true, "approximate": false, … }
}
```

**Eligibility.** Only accounts with at least one completed session appear. ADR-003 grants every signup
20 points, so ranking the raw table would put untouched new accounts above students who have only
learned. Applied in the query, not the client, so paging cannot reveal an ineligible account.

**Ordering.** Points → unique mentees → sessions taught → signup date. Ties share a rank and the next
distinct score skips (1, 2, 2, 4).

**`bonusPoints`** is how much of a total came from reaching learners for the first time. The bonus is
already inside `points` and therefore already affects rank; this makes that contribution legible.

**Caching.** Served from a snapshot rebuilt at most every `LEADERBOARD_CACHE_MS` (default 5 minutes),
capped at `LEADERBOARD_MAX_ROWS` (default 500). `cached`, `generatedAt` and `nextRefreshAt` state its
age — a leaderboard a few minutes behind is fine, one that lies about being live is not. `truncated`
is `true` when `totalRanked` exceeds the snapshot.

**`you`** carries the caller's own standing even when they are outside the requested page, so the board
says something to every student and not only the leaders. `ranked: false` comes with a `reason`.
`approximate: true` means the caller sits beyond the snapshot cap and their rank came from a
points-only count.

### `POST /leaderboard/refresh` · **ADMIN**

Drops the snapshot and rebuilds immediately. Admin-only because it bypasses the cache that bounds the
query.

---

## Notifications

Session notifications (P2-07). Every read is scoped to the caller inside the query, so there is no
code path on which one student sees another's.

### `GET /notifications` · auth required

Query: `page`, `limit`, `unread=true`.

```json
{
  "success": true, "page": 1, "limit": 20, "totalPages": 1,
  "totalNotifications": 3, "unreadCount": 2,
  "notifications": [
    { "_id": "…", "type": "CONFIRM_NEEDED", "title": "Priya confirmed your python session — your turn",
      "body": "It only counts as completed once you confirm too…", "link": "/sessions",
      "readAt": null, "createdAt": "…",
      "actorId": { "_id": "…", "name": "Priya Sharma", "handle": "priya-sharma" },
      "sessionId": { "_id": "…", "skill": "python", "status": "ACCEPTED" } }
  ]
}
```

| Type | Sent to | On |
|---|---|---|
| `SESSION_REQUESTED` | teacher | a learner asks |
| `SESSION_ACCEPTED` | learner | the teacher accepts |
| `SESSION_DECLINED` | learner | the teacher declines |
| `SESSION_CANCELLED` | the other party | either cancels |
| `CONFIRM_NEEDED` | the other party | one party confirms |
| `SESSION_COMPLETED` | both | settlement |
| `FEEDBACK_RECEIVED` | teacher | a learner rates the session |

Titles and bodies are rendered at write time, not read time: a notification describes what happened
*then*, and re-deriving the text would make an old one silently restate current state.

`CONFIRM_NEEDED` is the one that most directly protects the graded metric — a session that was taught
but sits at one confirmation is a completion the §6.1 rate loses.

### `PATCH /notifications/:notificationId/read` · auth required

Returns the updated row and the new `unreadCount`. Idempotent: re-reading does not move `readAt`.
**404** — not 403 — for someone else's notification, since a 403 would confirm it exists.

### `POST /notifications/read-all` · auth required

Clears the badge in one call. Returns `{ "updated": n, "unreadCount": 0 }`.

**Email is not enabled.** P2-07 lists it as optional; sending it needs an SMTP transport and a
deliverable from-address this project does not have. `notification.service.js` carries a single
documented seam (`EMAIL_ENABLED=true` logs what would be sent) rather than a half-transport that
silently drops mail. The pilot runs on in-app notifications, and P3-10 should say so.

---

## Channels and messages

Five canonical channels (ADR-002): `lending`, `borrowing`, `lost`, `found`, `general`. All routes
require auth.

### `GET /channels`

Active channels. `itemKind` is `LENDING` · `BORROWING` · `LOST` · `FOUND`, or `null` for
discussion-only channels.

```json
{ "success": true, "channels": [ { "_id": "…", "name": "Lending", "slug": "lending", "description": "…", "type": "PUBLIC", "itemKind": "LENDING", "isActive": true } ] }
```

### `GET /channels/:channelId`

### `GET /channels/:channelId/messages`

Query: `page` (1), `limit` (30, max 100). Page 1 is the **newest** messages, returned reversed so
they render oldest-to-newest.

```json
{ "success": true, "page": 1, "limit": 30, "totalPages": 2, "totalMessages": 45, "messages": [ { "_id": "…", "channelId": "…", "senderId": { "_id": "…", "name": "…" }, "content": "…", "createdAt": "…" } ] }
```

### `POST /channels/:channelId/messages`

Body `{ content }` — 1–2000 characters, trimmed. **201**. Also broadcasts `new_message` over
Socket.IO. Prefer the socket for live chat; this is the REST fallback.

---

## Item posts

Lending, borrowing, lost, and found posts. Structured rather than free chat because §6.2 measures
resolved-versus-posted **per type**, which cannot be recovered from message text afterwards.

### `POST /channels/:channelId/items`

Body `{ title, description? }` — title 3–120 characters.

**`kind` is taken from the channel, never from the body**, so a post cannot be mislabelled into a
category its channel does not collect.

**400** in a discussion-only channel (`itemKind: null`), e.g. `general`.

### `GET /channels/:channelId/items`

Query: `page`, `limit`, `status` (`OPEN` · `RESOLVED`).

```json
{ "success": true, "totalItems": 3, "openCount": 2, "resolvedCount": 1, "items": [ … ] }
```

`openCount` and `resolvedCount` are the §6.2 denominator and numerator for that channel.

### `PATCH /items/:itemId/resolve`

Author or `ADMIN` only — **403** otherwise. One-way: **400** if already resolved. Stamps `resolvedAt`
and `resolvedBy` (not always the author). Reopening is deliberately not modelled — a re-listed item
is a new post, so the resolution count stays honest.

---

## Admin

### `POST /admin/promote`

Body `{ email, key }` where `key` matches `ADMIN_BOOTSTRAP_KEY`. Promotes a user to `ADMIN`, and
backfills a handle if the account predates ADR-007. Unauthenticated by necessity — it exists to create
the first admin, who cannot yet authenticate as one. **403** on a wrong key.

> P3-05 should review this. It is a single shared secret with no rate limit and no audit trail.

### `GET /admin/metrics` · **ADMIN**

The §6 measurement surface (P2-04). **Every formula is specified in [`METRICS.md`](METRICS.md), which
was written before the engine** — §10 names measurement ambiguity as a project risk, and a metric
invented while coding is a metric shaped by whatever was convenient to query.

Query: `from`, `to` — ISO dates, `from` inclusive, `to` exclusive. Omit both for all-time. **400** on
an unparseable date or a backwards window, rather than silently measuring all time and answering a
different question than the one asked.

```json
{
  "success": true, "generatedAt": "…",
  "window": { "from": null, "to": null, "allTime": true, "note": "…still settling…" },

  "primary": {
    "metric": "Session completion rate (§6.1)",
    "completionRate": 0.75, "target": 0.6, "meetsTarget": true,
    "requested": 8, "completed": 6,
    "funnel": { "requested": 8, "accepted": 7, "completed": 6, "declined": 1, "cancelled": 0,
                "expired": 0, "stillOpen": 1, "halfConfirmed": 1,
                "acceptanceRate": 0.875, "declineRate": 0.125, "cancelRate": 0, "expiryRate": 0 },
    "latency": { "medianHoursToAccept": 3.2, "medianHoursToComplete": 26.5 },
    "completedInWindow": 6
  },

  "secondary": {
    "uniqueMenteeReach": { "uniqueMenteeReach": 2.5, "meanBranchReach": 1.5, "activeMentors": 2,
                           "activeLearners": 4, "totalCompletedSessions": 6, "distinctPairs": 5, "maxReach": 3 },
    "channelActivity": { "byKind": { "LENDING": { "posted": 2, "resolved": 1, "open": 1, "resolutionRate": 0.5 }, … },
                         "posted": 6, "resolved": 3, "overallResolutionRate": 0.5 },
    "clarity": { "clarityScore": 4.33, "scale": { "min": 1, "max": 5 }, "responseCount": 3,
                 "responseRate": 0.5, "distribution": { "1": 0, "2": 0, "3": 0, "4": 2, "5": 1 } },
    "uptime": { "value": null, "target": 0.99, "reason": "Not derivable from application data…", "owner": "P3-04" }
  },

  "economy": { "minted": 73, "burned": 5, "net": 68, "ledgerRows": 6, "byType": { … } },
  "participation": { "registeredInWindow": 4, "totalUsers": 4, "requestsFromListings": 3 },
  "integrity": { "ledgerReconciles": { "pass": true, … }, "orphanSettlements": { … },
                 "bonusCapRespected": { … }, "negativeBalances": { … } },
  "sources": { "completionRate": "Session.requestedAt (cohort) + Session.status = COMPLETED", … }
}
```

Points worth knowing before quoting a number from this:

- **Rates are unit fractions in `[0, 1]`,** converted at the display edge only.
- **`null` always means "not measurable in this window", never zero.** Zero requests is an absence of
  data, and reporting 0% for it would understate the platform in the period before launch.
- **`completionRate` is cohort-based** on `requestedAt`. `completedInWindow` is reported separately as
  an activity count and is *never* the rate's numerator — mixing the two lets the rate exceed 100%.
- **`uniqueMenteeReach` deliberately uses `completedAt`,** because it measures teaching delivered
  rather than requests made. Each metric names its own timestamp in `sources`.
- **`halfConfirmed`** counts sessions taught but settled by only one party: lost completions, not
  failed ones, and the number P2-07 exists to drive to zero.
- **`sources`** names the stamped field behind each figure, so the arithmetic can be checked against
  the database instead of taken on trust.

### `GET /admin/audit` · **ADMIN**

The points-gaming audit view (P2-08). Query: `page`, `limit` (50, max 200), `userId`, `type`,
`minPairSessions` (4).

```json
{
  "success": true,
  "guards": { "teachAward": 10, "learnCost": 5, "uniqueLearnerBonus": 3, "uniqueBonusCap": 30,
              "repeatPairDecay": 0.5, "minTeachAward": 2,
              "pairSessionWindowDays": 7, "pairSessionMaxPerWindow": 3, "note": "…ADR-006." },
  "reciprocalPairs": { "threshold": 4, "flaggedCount": 1,
    "pairs": [ { "users": [ { "id": "…", "name": "…", "handle": "…" }, { … } ],
                 "sessionCount": 6, "teachCountByLow": 3, "teachCountByHigh": 3,
                 "reciprocity": 1, "flagged": true, "firstSessionAt": "…", "lastSessionAt": "…" } ] },
  "integrity": { … },
  "ledger": { "page": 1, "limit": 50, "totalTransactions": 42, "transactions": [ … ] }
}
```

`reciprocity` is `1 - |low - high| / total`: 1.0 is perfectly alternating, 0 is entirely
one-directional. A genuine mentorship is lopsided, so an evenly alternating pair over many sessions is
the shape of two accounts trading points.

Reciprocal pairs are **surfaced, not blocked.** The ADR-006 decay already removes most of the profit,
and a false positive should cost an admin a glance rather than a student their account.

Read-only by construction: the ledger model refuses every mutation path, so a balance is corrected by
appending a compensating movement, never by editing history.

---

## Socket.IO

Connect with the access token in the handshake: `{ auth: { token } }`.

| Event | Direction | Payload |
|---|---|---|
| `join_channel` | client → server | `channelId` — joins `channel:<id>`, leaves the previous room |
| `leave_channel` | client → server | `channelId` |
| `send_message` | client → server | `{ channelId, content }` — persists, then broadcasts |
| `new_message` | server → client | the message, sender populated |
| `typing_start` / `typing_stop` | both ways | `channelId` out; `{ channelId, userId, name }` back |
| `notification` | server → client | one notification row (P2-07) |
| `error_message` | server → client | a string reason |

The sender is resolved from the token server-side, never trusted from the payload.

**Notifications** are pushed to a per-user room joined from the authenticated handshake identity, never
from a client-supplied id — otherwise anyone could subscribe to anyone else's. The persisted row is the
source of truth; the emit only decides whether the bell updates now or on the next load, so a client
with no socket degrades to polling rather than to silence.
