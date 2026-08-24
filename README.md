# UniVerse — Campus Community & Skill-Exchange Platform

A trust-based campus platform with two pillars: **community channels** for lending, borrowing, and
lost-and-found, and **Skill Swap**, a peer-mentorship marketplace with a points-based reputation.

Course project for UCS503P, Thapar Institute of Engineering and Technology.
Delivery plan: [`docs/phases/`](docs/phases/README.md) · Decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md)

**Status: Phases 1 and 2 complete.** The §9.1 initial deliverable and the §9.2 subsequent
deliverables are implemented and tested, along with the §6 measurement surface the project is graded
on. Staging deployment is still blocked on a hosting choice (P1-11).

---

## What works today

### Skill Swap (§4.1)
- **Profile** — branch, skills you can teach, skills you want to learn, points balance, sessions
  taught/taken, unique-mentee count, clarity score, and a public share handle.
- **Listings** — publish a skill, browse the marketplace, search across titles, tags and descriptions
  on an indexed text search, filter by tag or mode. Owner-only edit and delete; delete is soft, so
  completed sessions keep their reference.
- **Recommendations** — the landing tab ranks listings by how many of your learning goals their tags
  match, and says so. Plain set intersection: §5.2 disclaims personalisation and §4.3 rules out ML.
- **Session flow** — request → accept/decline → **both parties confirm** → complete. Either party can
  cancel. One party can never complete a session alone.
- **Points engine** — teaching pays more than learning costs; a first session with a new learner earns
  a capped bonus; repeat sessions with the same learner pay less, so breadth beats repetition; every
  movement is written to an append-only ledger you can read in your profile.
- **Notifications** — in-app, live over Socket.IO with a polling fallback, on request, accept,
  decline, cancel, confirm-needed, completion, and rating. Email is deliberately not wired up.
- **Leaderboard** — ranked on points from a cached snapshot, showing how much of each total came from
  reaching new learners, and your own standing even when you are off the visible page.
- **Clarity ratings** — the learner rates a completed session 1–5. One rating per session, immutable,
  and comments reach the mentor without the rater's name.
- **Shareable profile** — a read-only `/p/:handle` page anyone can open, with server-rendered
  open-graph tags so a pasted link previews properly, plus copy-link and PNG export.

### Community channels
- Five canonical channels: **Lending · Borrowing · Lost · Found · General**.
- **Item posts** with `OPEN` / `RESOLVED` state in the four item channels, so resolution rate is
  measurable per type. The post's category comes from its channel, not from the request body.
- **Real-time chat** in every channel over Socket.IO, with typing indicators and paginated history.

### Measurement and integrity
- **`GET /admin/metrics`** computes the §6.1 completion rate against its ≥60% target plus every
  secondary metric straight from stamped timestamps — no manual counting. Formulas were written down
  in [`docs/METRICS.md`](docs/METRICS.md) *before* the engine, and the response names the timestamp
  behind each number so the arithmetic is checkable.
- **`GET /admin/audit`** shows the guards in force, pairs trading suspiciously in both directions, the
  ledger, and four integrity checks (balances reconcile, no orphaned settlements, bonus cap respected,
  no negative balances).
- **Anti-gaming guards** — per-pair rate limit and diminishing returns on repeat pairs, both enforced
  server-side and both proven by test. See [ADR-006](docs/DECISIONS.md).
- **Uptime is not self-reported.** The metrics endpoint returns `null` for it with a reason: a
  database that was unreachable records nothing about having been unreachable. P3-04 owns the probe.

### Platform
- Dual-token JWT auth (15m access / 7d refresh) with server-side revocation on logout.
- One unauthenticated read — the public profile summary — with a field list pinned by test.
- Optional college-email domain gating (§4.3) — **off by default; P3-05 turns it on**.
- `GET /health` with database status; 503 when Mongo is unreachable.
- **CI** on every PR: server tests, client lint, client build.
- **CD** to staging: one Docker image carrying API + client, published to GHCR.
- 254 backend tests across 14 suites, plus a 79-check HTTP smoke test that runs against a deployed
  instance.

---

## Tech stack

- **Frontend** — React 19, Vite 8, Tailwind CSS v4, React Router 7, Axios, Socket.IO client, Lucide.
- **Backend** — Node.js, Express 4, Socket.IO, JWT, bcryptjs, Zod, Helmet, CORS, rate limiting.
- **Database** — MongoDB with Mongoose. See [ADR-001](docs/DECISIONS.md) for why we stayed on Mongo
  rather than migrating to Postgres.
- **Testing** — Vitest + Supertest, with an ephemeral `mongodb-memory-server` per test file.

---

## Getting started

### 1. Install

```bash
cd universe/server && npm install
cd ../client && npm install
```

### 2. Configure

Copy `universe/server/.env.example` to `universe/server/.env` and fill it in:

```bash
cd universe/server
cp .env.example .env
```

Generate the two JWT secrets yourself — never reuse a value from a README or an example file:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

`.env` is gitignored. `.env.example` is the committed template and holds placeholders only.
See [ADR-003](docs/DECISIONS.md) for what the points constants mean.

*If `MONGODB_URI` is left blank, the server starts a local MongoDB with a persistent data directory
at `universe/data/db`, so local data survives restarts.*

### 3. Run

```bash
# Backend, port 5000 — seeds the canonical channels on boot
cd universe/server && npm run dev

# Frontend, port 5173
cd universe/client && npm run dev
```

Channels are seeded automatically on every boot (idempotent), so a fresh clone comes up usable.
`npm run seed` still works standalone if you want to run it by hand.

> One caveat with the zero-config database: `data/db` is a single MongoDB data directory, so don't run
> `npm run seed` and `npm run dev` at the same time — they will contend for the same lock. Set
> `MONGODB_URI` to a real MongoDB to avoid this entirely.

### 4. Verify

```bash
cd universe/server
npm test                 # 254 tests, no running server needed
npm run smoke            # 79 checks against http://localhost:5000
npm run demo-seed        # a small cohort with listings, posts, sessions and ratings
```

---

## Scripts

| Location | Command | Does |
|---|---|---|
| `server` | `npm run dev` | Start with reload, seeding channels on boot |
| `server` | `npm start` | Production start |
| `server` | `npm test` | Vitest suite |
| `server` | `npm run seed` | Seed channels standalone |
| `server` | `npm run smoke [url]` | End-to-end HTTP check of the core loop and Phase 2 surfaces |
| `server` | `npm run demo-seed [url]` | Demo cohort: students, listings, item posts, sessions in every state, ratings |
| `server` | `npm run create-admin` | Create an admin user |
| `client` | `npm run dev` | Vite dev server |
| `client` | `npm run build` | Production bundle |
| `client` | `npm run lint` | oxlint |

---

## Documentation

| Document | Contents |
|---|---|
| [`docs/API.md`](docs/API.md) | Every endpoint, request and response shapes, error codes, socket events |
| [`docs/METRICS.md`](docs/METRICS.md) | The §6 metric definitions and formulas, written before the engine |
| [`docs/STATES.md`](docs/STATES.md) | Session and ItemPost state machines, timestamps, settlement contract |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architecture decision records and known open items |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | Docker image, CI/CD pipeline, required secrets and env vars |
| [`docs/phases/`](docs/phases/README.md) | Phase 1–3 plan with acceptance criteria |

---

## Project layout

```
universe/
├── client/                        # React + Vite frontend
│   └── src/
│       ├── components/            # SkillsEditor, ListingCard, SessionCard, NotificationBell,
│       │                          #   FeedbackModal, ItemPostPanel, modals
│       ├── pages/                 # Login, Register, Dashboard, SkillSwap, Sessions,
│       │                          #   Leaderboard, Profile, PublicProfile, Admin
│       ├── services/              # Axios instance + one module per resource
│       ├── hooks/                 # useSocket (one shared connection)
│       ├── utils/                 # shareCard (SVG → PNG export)
│       └── context/               # AuthContext
│
├── server/
│   └── src/
│       ├── models/                # User, Channel, Message, SkillListing, Session,
│       │                          #   PointsTransaction, PairStat, ItemPost,
│       │                          #   SessionFeedback, Notification
│       ├── controllers/           # auth, user, channel, listing, session, item,
│       │                          #   leaderboard, notification, feedback, admin
│       ├── services/              # points (the ledger), guards, metrics,
│       │                          #   leaderboard, notification, socket
│       ├── routes/ middleware/ validations/ config/ utils/
│       ├── scripts/               # seed, smoke, demo-seed, create-admin
│       └── tests/                 # 14 suites, 254 tests
│
├── docs/                          # API, METRICS, STATES, DECISIONS, DEPLOY, phases/
├── Dockerfile                     # Single image: API + built client
└── .github/workflows/             # ci.yml, deploy-staging.yml
```

---

## Roadmap

**Phase 3** — index and pagination audit with `explain()` evidence, load smoke test, uptime
monitoring, security pass (including turning on college-email verification and fixing the per-IP
rate limit), founding mentor cohort, baseline interviews, and the 20–30 user pilot. See
[`docs/phases/PHASE-3.md`](docs/phases/PHASE-3.md).

Carried into Phase 3 from earlier phases:

- **P1-11** — staging deploy is built and gated on CI but needs a hosting choice
  (`STAGING_DEPLOY_HOOK_URL`, `STAGING_BASE_URL`).
- **Auth rate limiting is per IP**, and a campus sits behind NAT. Mitigated by a generous default;
  P3-05 owns the real fix.
- **College-email gating is inert** until `UNIVERSITY_EMAIL_DOMAIN` is set (P3-05).
- **Email notifications are not wired up** — the pilot runs on in-app notifications.
