# SkillSwap — Architecture & Tech Stack

> [!IMPORTANT]
> **SUPERSEDED — do not build against this document.**
>
> The Postgres/Prisma migration and the Redis, BullMQ, and LiveKit additions proposed below were
> **not adopted**. See [`docs/DECISIONS.md`](../../DECISIONS.md) ADR-001: the project stays on
> MongoDB/Mongoose per proposal §5.3, and ledger integrity is handled at the application layer in
> P1-07 instead.
>
> This file is retained for its reasoning, which stays valid on its own terms — if the pilot
> surfaces real points-correctness bugs, ADR-001 gets reopened at Phase 3 and this is the starting
> point. Until then, the active plan is [`docs/phases/`](../../phases/README.md).

> Credit-based campus skill-sharing platform, built on top of the existing **UniVerse** MVP
> (Express + Socket.IO + React 19). This document is Deliverable #1.

---

## 0. The one decision that gates everything: MongoDB → PostgreSQL

The existing UniVerse code runs on **MongoDB/Mongoose** with a zero-config
`mongodb-memory-server`. Your spec asks for **Prisma/PostgreSQL**. This is not a
cosmetic preference — it's the correct call, and here's the honest reasoning.

**SkillSwap is a bank, not a chat app.** The heart of the product is a credit
economy: balances that must never be wrong, awards that must never double-fire,
and fraud rules that reason over *relationships between users*. That workload wants:

| Requirement | Why Postgres wins | Why Mongo hurts here |
|---|---|---|
| **Atomic multi-row writes** (debit learner, credit teacher, write ledger, bump pair-stats — all or nothing) | Real ACID transactions across tables | `mongodb-memory-server` can't do reliable multi-doc transactions without a replica set |
| **Idempotency** (a webhook that fires twice must not pay twice) | `@unique` on `idempotencyKey` = DB-enforced | App-level guards only; races slip through |
| **Ledger integrity** (`SUM(amount)=0` per transaction) | Constraints + `SERIALIZABLE`/`SELECT … FOR UPDATE` | Hand-rolled |
| **Leaderboards, diversity scores, wash-trade detection** | These are `GROUP BY`, `JOIN`, window functions | Aggregation pipelines get ugly and slow |
| **A money invariant you can prove** | Relational constraints | Convention only |

**What migrating costs you: ~1 day, not a rewrite.** The parts of UniVerse that
have nothing to do with data storage port over almost untouched:

- ✅ **Auth flow shape** — dual-token JWT (15m access / 7d refresh), bcrypt, the
  `generateAccessToken`/`comparePassword` logic → moves to a service module.
- ✅ **`socket.service.js`** — the handshake middleware, channel join/leave,
  `send_message` broadcast pattern → identical; only `User.findById` becomes
  `prisma.user.findUnique`.
- ✅ **Middleware** — `authMiddleware`, `errorMiddleware`, `validate` (Zod) → unchanged.
- ✅ **`ApiError` / `asyncHandler` utils** → unchanged.
- ✅ **The entire React/Vite/Tailwind v4 client shell** → unchanged; it talks to the
  same `/api/v1` REST contract and the same Socket.IO events.

Only the **data-access layer** changes: Mongoose models → Prisma schema, and
`.find()/.save()` calls → `prisma.*`. Everything above the repository line survives.

> **If you must stay on Mongo** (e.g. deadline, hosting constraint): it's doable, but
> you take on manual transaction management via a replica set, app-enforced
> idempotency, and slower/clunkier aggregation for leaderboards. Every guarantee below
> becomes "by convention" instead of "by constraint." I recommend against it for the
> ledger, but the schema in this repo maps 1:1 onto Mongoose if you decide otherwise.

---

## 1. Complete tech stack

### Frontend
- **React 19 + Vite 8 + Tailwind CSS v4** — *keep what UniVerse already has.* Modern, fast, no reason to touch it.
- **react-router-dom 7** — routing (already in place).
- **axios** with the existing token-refresh interceptor — REST client.
- **socket.io-client 4** — realtime chat + presence (already in place).
- **livekit-client** — voice rooms (new; the only significant client addition).
- **@tanstack/react-query** *(recommended add)* — server-state cache for balances,
  leaderboards, sessions. Keeps the credit balance fresh without manual refetch soup.
- **lucide-react** — icons (already in place).

### Backend
- **Node.js + Express 4** — *keep.* Same app skeleton (`app.js`/`server.js`).
- **Prisma ORM** — type-safe data layer, migrations, the schema in `server/prisma/schema.prisma`.
- **Zod** — request validation (already the project's validator).
- **JWT (jsonwebtoken) + bcryptjs** — auth (already in place).
- **helmet, cors, express-rate-limit** — hardening (already in place).
- **BullMQ + Redis** — background jobs: **credit settlement**, **nightly fraud scans**,
  **leaderboard materialization**, email/OCR verification. The economy needs
  *deferred* work (escrow cooldown, scheduled scans) that HTTP handlers can't own.

### Database
- **PostgreSQL 16** — primary store: the ledger, users, sessions, items, everything relational.
- **Redis** — BullMQ queue backend, Socket.IO adapter (horizontal scale), hot caches
  (leaderboard snapshot, rate-limit counters).

### Real-time Audio / Chat
- **Chat/presence → Socket.IO** — already built; extend, don't replace.
- **Voice → LiveKit** (open-source WebRTC SFU, self-host or LiveKit Cloud).
  - Why not raw WebRTC mesh? Mesh dies past ~4–5 participants (N² connections). An
    SFU scales to real "masterclass" sizes.
  - **The killer feature for us:** LiveKit emits **server-side webhooks**
    (`participant_joined`, `participant_left`, `room_finished`). That gives a
    **server-attested attendance record the client cannot forge** — which is exactly
    the "Proof of Interaction" oracle the credit engine needs before it pays anyone.

### Verification (Thapar ID)
- **Primary:** institutional **email-domain gating** (`@thapar.edu`) + **email OTP**.
  Cheap, reliable, blocks 95% of outsiders.
- **Secondary:** **ID-card image upload → OCR (Tesseract) → admin review queue**.
  OCR extracts roll number/name; a human confirms edge cases. Never trust OCR alone
  to grant access.

### Supporting
- **Object storage (S3-compatible / Cloudflare R2)** — proof artifacts, ID images, avatars.
- **Nodemailer / Resend** — OTP + notification email.
- **Vitest + Supertest** — testing (already the project's stack); add ledger-invariant tests.

---

## 2. System diagram (logical)

```
                    ┌─────────────────────────────────────────┐
   React 19 client  │  Dashboard · Leaderboard · Channels ·    │
   (Vite/Tailwind)  │  Voice (LiveKit) · Wallet · Items · Events│
                    └───────────┬───────────────┬─────────────┘
                       REST /api/v1        Socket.IO      LiveKit WS
                                │               │             │
                    ┌───────────▼───────────────▼─────────────▼──────┐
                    │              Express + Socket.IO server          │
                    │  auth · sessions · credits · items · channels    │
                    │  ┌────────────────────────────────────────────┐  │
                    │  │  Credit Engine (the ledger service)        │  │
                    │  │  award() · settle() · quote() — TX-safe    │  │
                    │  └────────────────────────────────────────────┘  │
                    └───┬──────────────┬─────────────────┬─────────────┘
                        │              │                 │
                   ┌────▼────┐   ┌─────▼─────┐    ┌──────▼───────┐
                   │Postgres │   │  Redis    │    │  LiveKit     │
                   │(Prisma) │   │ BullMQ +  │    │  SFU +       │
                   │ LEDGER  │   │ SIO adapt │    │  webhooks────┼──► /webhooks/livekit
                   └─────────┘   └───────────┘    └──────────────┘
                        ▲              │
                        │        ┌─────▼──────────────────────────┐
                        └────────┤ Workers: settlement · fraud    │
                                 │ scan · leaderboard · OCR/email │
                                 └────────────────────────────────┘
```

---

## 3. Core design principles (carried into schema + engine)

1. **Credits are integers.** Never floats. No rounding drift in money.
2. **Double-entry ledger is the source of truth.** `LedgerEntry` rows are immutable;
   `SUM(amount) = 0` per transaction. Balances on `CreditAccount` are a *cache* updated
   in the same DB transaction — reconcilable from the ledger at any time.
3. **Credits settle through escrow.** An award lands **PENDING**, then settles to
   **AVAILABLE** only after proof is accepted *and* a cooldown passes. This window is
   where fraud scans get to say "no."
4. **Attendance is server-attested, not self-reported.** LiveKit webhooks +
   both-parties-confirm + a proof artifact. Mutual confirmation *alone* can never clear
   the bar (two colluders both click "yes").
5. **Every pair of users has exactly one stats row** (canonical ordering
   `userLowId < userHighId`). Diminishing returns and wash-trade detection read from it.
6. **The economy has sinks.** Learner pays a fraction, system mints the rest, signup
   grants seed liquidity, and credits get spent (event hosting, item deposits, cosmetics)
   so the supply doesn't inflate to worthlessness.

See `01-CREDIT-ENGINE.md` for the formulas and `02-API.md` for the endpoints.
