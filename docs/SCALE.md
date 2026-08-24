# Scalability — measured, not asserted

> **Tasks P3-01 (indexes and pagination) and P3-02 (stateless API, Socket.IO scale-out).**
> §7 of the proposal commits to pagination, indexing, and stateless API design. This file is the
> evidence for the first two and the honest statement of limits for the third.
>
> Every number in §1 comes from `npm run audit:index` (`server/src/scripts/index-audit.js`), and the
> raw `explain()` output it produced is committed as `docs/scale-audit.json`. Re-run it and the
> numbers reproduce — the generator is seeded.

---

## 1. Index and pagination audit (P3-01)

### 1.1 How to read the tables

Each row shows `keysExamined / docsExamined → nReturned` for one query, before and after.

**The number that matters is `docsExamined ÷ nReturned`.** At 1.0 the query reads exactly the
documents it returns. A ratio of 20 means the database read twenty documents to hand back one, and
that ratio is what grows when a system stops scaling.

`keysExamined` and `docsExamined` are properties of the query plan: deterministic, identical on every
run, and the basis for every claim below. **`ms` is indicative only** — the audit runs against an
in-memory MongoDB on a developer laptop, where cache warmth and background load move wall-clock far
more than the plan does. Where a time is quoted it is the median of five runs. Where a claim is made,
it rests on documents examined.

### 1.2 Audit conditions

| | |
|---|---|
| MongoDB | 6.0.14 |
| Users | 2,000 |
| Listings | 4,000 |
| Messages | 60,000 (70% in `general`, so the busy channel is actually busy) |
| Sessions | 12,000 |
| Page size | 30 messages, 20 listings |
| Deep page | page 50 (`skip` 1,470) |

**Not pilot scale, on purpose.** §6.3 pilots with 20–30 students, where every query here is fast
whether it is indexed or not — a collection scan over 30 documents is invisible. §7 asks whether the
design *holds*, so the audit models one busy campus year instead. The point of measuring at 60,000
messages is to see the shape of the curve before the pilot, not after launch.

"Before" is not a reconstruction from memory. Every before-query shape was read out of
`git show HEAD:` for the Phase 1 controllers, and each before-case runs with **only the indexes that
existed at that point**, enforced by hiding the rest (`collMod … hidden: true`).

### 1.3 Channel messages — offset → cursor

| Query | Before (Phase 1) | After (P3-01) | Ratio before → after |
|---|---|---|---|
| Page 1, limit 30 | 30k / 30d → 30 | 31k / 31d → 31 | 1.0 → 1.0 |
| **Page 50** (skip 1,470) | **1,500k** / 30d → 30 | **31k** / 31d → 31 | 1.0 → 1.0, keys **48× fewer** |
| Total count, per page | **41,912k** / 0d → 41,911 · 49 ms | *no query* | — |

Three things this shows.

**Page 1 is unchanged**, which matters: a cursor is not a trade that makes the common case worse. The
31-vs-30 is the deliberate extra row that answers `hasMore` without a second query.

**Page 50 is where offset paging fails.** `skip(1470)` makes MongoDB walk and discard 1,470 index
keys before returning 30 — 1,500 keys examined for 30 documents. The cost grows linearly with depth,
so page 100 would examine 3,000 and page 500 would examine 15,000. The cursor query examines 31 keys
at *any* depth, because `{ channelId, _id: { $lt: cursor } }` sorted by `_id` descending is a range
seek into the `{ channelId: 1, _id: -1 }` index rather than a walk from the top.

**The count was the single largest cost on the page, and it was invisible.** Phase 1 returned
`totalMessages`, so every request — including page 1, the one every student loads — ran a
`countDocuments` over the whole channel: 41,912 index keys, and the only case in this audit where the
median time is large enough to be worth quoting at 49 ms. It bought a page-number display in a chat
log, where nobody navigates by page number. P3-01 returns `hasMore` instead, which the extra-row
trick already answers, so the query is gone rather than optimised.

Cursor pagination has one real cost, stated for completeness: **you cannot jump to page 50.** A
client has to walk. For a chat log that is not a loss — nobody jumps to page 50 of a conversation —
but it is why listings keep offset paging (§1.6).

### 1.4 Listings browse — P2-06's compound indexes

| Query | Before (Phase 1 indexes) | After (P2-06 indexes) | Ratio |
|---|---|---|---|
| Default: active, newest first | 20k / 20d → 20 | 20k / 20d → 20 | 1.0 → 1.0 |
| Tag filter (`tag=python`) | 231k / **231d** → 20 | 20k / **20d** → 20 | **11.6 → 1.0** |
| Mode filter (`mode=ONLINE`) | 59k / **59d** → 20 | 20k / **20d** → 20 | **3.0 → 1.0** |

The default browse was already served correctly in Phase 1 — `{ isActive: 1, createdAt: -1 }` does
both halves of that query — so P2-06 changed nothing there, and the audit confirms it rather than
assuming it.

The tag filter is the interesting one, and **not for the reason the audit script originally
predicted.** Phase 1 had two indexes and neither did both jobs: `{ tags, isActive }` could find the
tag but could not supply `createdAt` order, while `{ isActive, createdAt }` supplied the order but
knew nothing about tags. The planner chose the second and filtered tags out of the stream — so the
measured cost is 231 documents read and discarded to find 20 matches, *not* the in-memory sort we
expected to see. Both available plans were bad, in different ways. P2-06's
`{ isActive: 1, tags: 1, createdAt: -1 }` does both jobs in one index, and the ratio goes to 1.0.

The 11.6 figure is a property of this dataset — it is roughly "how far back do you read before you
find 20 listings with this tag", so a rarer tag would read further. That is exactly why the ratio
matters more than the absolute: an unindexed filter's cost depends on how rare the thing you are
looking for is, and rare is the normal case for a tag search.

### 1.5 Listings search — regex → text index

| Query | Before (`$regex` on title) | After (`$text`) | Ratio |
|---|---|---|---|
| `q=python` | 433k / **433d** → 20 | 22k / **44d** → 20 | **21.6 → 2.2** |

Phase 1 matched `title` with a case-insensitive regex, which no index can serve, so the planner fell
back to the sort index and filtered — 433 documents read for 20 results. It also could not see tags
or descriptions at all, so a listing tagged `photography` with a title of "Weekend crash course" was
unfindable.

The `listing_search` text index brings the ratio to 2.2. Not 1.0, and it should not be: the plan is
`IXSCAN → FETCH → TEXT_MATCH`, so a document whose term appears only in a field the query does not
match still gets fetched before being rejected. 2.2 is the cost of relevance scoring across three
weighted fields, and it does not grow with collection size the way the regex scan does.

**The substring fallback is still unindexed, by design.** A word index cannot match the prefix
`pyth`, and students type prefixes, so an empty text result retries as a regex. That path has the
same cost profile as the Phase 1 search — but it only ever runs *after* the indexed path returned
nothing, so it never runs on a query that matters. Documented here rather than left as a surprise.

### 1.6 Pagination policy: cursor for messages, offset for listings

Offset paging is not wrong everywhere, and P3-01 deliberately did not remove it everywhere.

| Surface | Paging | Why |
|---|---|---|
| Channel messages | **Cursor** (`before=<id>`) | Append-heavy and deep. Both offset failures bite: cost grows with depth, and an arriving message shifts every offset so "load older" repeats or skips a message. |
| Listings browse | **Offset** (`page=`) | Filtered result sets are small (§1.4: 20 of 4,000), students want page numbers and a total count, and writes are rare enough that a shifting offset is not a real problem. |
| Leaderboard | **Offset, in memory** | Paged out of a cached snapshot capped at 500 rows, so paging touches no database at all. |
| Sessions, notifications | **Offset** | Bounded per user. A student's inbox does not reach page 50. |

The distinction that decides it is **write rate at the head of the list**, not size. A chat channel
grows at the point you are paging away from; a listings page does not.

### 1.7 Leaderboard — the finding this audit exists to produce

| Query | Before (no rank index) | After (P2-02 rank index) | |
|---|---|---|---|
| Snapshot rebuild, top 500 | 0k / 2,000d → 500 · **in-memory SORT** | 500k / 500d → 500 | ratio 4.0 → **1.0** |
| Snapshot rebuild, **cold start** | 0k / 2,000d → 40 · **in-memory SORT** | **2,000k / 2,000d → 40** | ratio 50 → **50** |
| Eligible count | 0k / **2,000d** → 1,231 | 0k / **2,000d** → 1,231 | **unchanged** |

The first row is the good news, and taken alone it would be misleading. The P2-02 index turns a
collection scan plus an in-memory sort of the whole user table into a clean indexed read: 500 keys
for 500 rows, ratio 1.0.

**The other two rows are the finding.** `ELIGIBLE` is an `$expr`:

```js
{ $expr: { $gt: [{ $add: ["$sessionsTaught", "$sessionsTaken"] }, 0] } }
```

An `$expr` over two fields is **not an indexable predicate**. The index supplies the *sort order*
only; eligibility is then evaluated against each document after it is fetched. So:

- **Row 1 looks free because points and eligibility correlate.** A student with points has taught, so
  the filter rejects almost nothing near the top of the board and the walk stops after 500 rows. That
  is a property of the data, not of the index.
- **Row 2 is what the pilot launches into.** When few accounts are eligible, the same plan walks the
  entire index looking for 500 rows that do not exist: 2,000 keys and 2,000 documents to return 40.
  The index makes this case *no better* than the collection scan it replaced. P3-06 seeds a founding
  cohort and P3-08 onboards 20–30 students into a table where nearly nobody has completed a session
  yet — precisely this state.
- **Row 3 never improves at all.** `countDocuments(ELIGIBLE)` reads every document in the collection
  regardless of indexes, on every rebuild, forever.

**Decision: measure it, bound it, do not fix it in Phase 3.**

The cost is real but bounded on three sides: the snapshot is cached for `LEADERBOARD_CACHE_MS`
(default 5 minutes), capped at `LEADERBOARD_MAX_ROWS` (default 500), and the scan is O(users) rather
than O(users²). At 2,000 users a full rebuild measures 3–5 ms. Extrapolating linearly, 20,000 users
is ~50 ms once per five minutes, and 100,000 is ~250 ms once per five minutes. None of that is worth
touching the points settlement path for.

**The fix, for whoever needs it.** Replace the `$expr` with an equality on a denormalised boolean —
`isRanked`, maintained wherever `sessionsTaught`/`sessionsTaken` increment — and lead the rank index
with it: `{ isRanked: 1, pointsBalance: -1, uniqueMenteeCount: -1, sessionsTaught: -1, createdAt: 1 }`.
An equality on the leading field followed by the sort keys is the ESR shape MongoDB serves entirely
from the index, which would make both bad rows above examine only eligible keys. It is deliberately
not done here because the write path it touches is the immutable-ledger settlement in
`points.service.js` — the most correctness-critical code in the project — and the measured benefit at
any plausible pilot or campus scale is single-digit milliseconds once per cache window.

**Trigger points.** Do it if any of these becomes true: the leaderboard needs to be live rather than
cached; the user table passes ~10⁶ rows; or `LEADERBOARD_MAX_ROWS` is raised enough that a rebuild
shows up in the p95 measured by P3-03.

### 1.8 Session inbox — not in the criteria, audited anyway

| Query | Before (no index) | After (P1-06 index) | Ratio |
|---|---|---|---|
| Requests to me, `REQUESTED`, newest first | 0k / **12,000d** → 7 · in-memory SORT | 7k / **7d** → 7 | **1,714 → 1.0** |

The acceptance criteria name messages, listings, and the leaderboard. This one is included because
P2-07 sends a notification for every request, accept, and confirm, and every one of those drives a
student to their inbox — making it the most-polled authenticated query in the pilot, and the one whose
failure would most directly suppress the §6.1 completion rate that Phase 3 is graded on.

Measured against the busiest mentor in the seeded data rather than an arbitrary account: an earlier
version of the audit used `users[0]`, whose inbox happened to be empty, and reported `nReturned: 0` —
a row that proved nothing. The P1-06 compound index serves it exactly, ratio 1.0.

### 1.9 What the audit did not cover

Stated so the coverage claim is not read as wider than it is.

- **`populate()` is a second query.** Every listing and message response resolves owners or senders
  through a separate `User.find({ _id: { $in: [...] } })`, which `explain()` on the outer query does
  not see. It is an `_id` lookup — always indexed, bounded by page size (≤30 ids) — so it is cheap,
  but it is one extra round trip per page and it is not in the numbers above.
- **Write-path cost of the indexes themselves.** Nine indexes on `sessions` and six on
  `skilllistings` all have to be updated on every insert. At pilot write rates this is irrelevant; it
  is the reason not to add indexes speculatively.
- **Aggregation pipelines** behind `GET /admin/metrics` and `GET /listings/recommended`. Both are
  admin-only or once-per-page-load, and neither is on a hot path. Worth auditing if either becomes so.
- **Concurrency.** Every measurement here is a single query against an idle database. Whether these
  plans hold up under simultaneous load is **P3-03's** question, not this one's.

### 1.10 Operational note: a stale index on a live database

`MessageSchema` no longer declares `{ channelId: 1, createdAt: 1 }` — the cursor query uses
`{ channelId: 1, _id: -1 }` instead. **Removing the line from the schema does not drop the index from
a database that already has it.** Any environment that ran Phase 1 or 2 code still carries it, still
pays to maintain it on every insert, and no query uses it.

```js
// Once per environment, after deploying P3-01:
db.messages.dropIndex("channelId_1_createdAt_1")
```

`Model.syncIndexes()` would also do it, and would drop any other undeclared index at the same time —
which is why this is written as an explicit one-liner rather than a call added to boot. Dropping
indexes as a side effect of a deploy is not a thing that should happen quietly.

---

## 2. Horizontal scale and stateless API (P3-02)

*Pending — P3-02.*
