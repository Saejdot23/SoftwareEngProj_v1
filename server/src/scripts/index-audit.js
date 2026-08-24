/**
 * Index and pagination audit (P3-01).
 *
 * §7 names pagination and indexing as scalability commitments, and the Phase 3
 * acceptance criteria ask for `explain()` evidence before and after on three
 * surfaces: channel messages, listings browse, and the leaderboard. This script
 * produces that evidence rather than asserting it.
 *
 * How it stays honest
 * -------------------
 * "Before" is not a guess about the old code — it is the old code. Every query
 * shape here was read out of `git show HEAD:` for the Phase 1/2 controllers, and
 * every "before" case runs with **only the indexes that existed at that point**,
 * enforced by hiding the rest (`collMod ... hidden: true`, MongoDB 4.4+). A
 * hidden index is invisible to the planner but still maintained, so hiding and
 * unhiding is reversible and costs no rebuild.
 *
 * What to trust in the output
 * ---------------------------
 * `keysExamined` and `docsExamined` are the durable evidence: they are properties
 * of the plan and are identical on every run. `ms` is indicative only — this runs
 * against an ephemeral in-memory server on a developer laptop, where a warm cache
 * and a noisy neighbour move wall-clock far more than the plan does. Where the
 * report quotes a time it quotes the median of `AUDIT_REPEATS` runs, and where it
 * makes a claim the claim rests on documents examined.
 *
 * The number that matters most is **docsExamined ÷ nReturned**. At 1.0 the query
 * reads exactly what it returns. Offset pagination makes that ratio grow with page
 * depth, which is the whole reason P3-01 exists.
 *
 * Usage
 * -----
 *   npm run audit:index                 # default scale, ephemeral database
 *   AUDIT_MESSAGES=200000 npm run audit:index
 *   MONGODB_URI=... npm run audit:index # against a real cluster (SEEDS DATA)
 *
 * Writes `docs/scale-audit.json` — the raw numbers `docs/SCALE.md` quotes, kept so
 * a reader can check the table against the run that produced it.
 */

import mongoose from "mongoose";
import { writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

import User from "../models/User.js";
import Message from "../models/Message.js";
import Channel from "../models/Channel.js";
import SkillListing from "../models/SkillListing.js";
import Session, { SESSION_STATUS } from "../models/Session.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

const int = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Scale.
 *
 * Not pilot scale — §6.3 pilots with 20–30 students, where every query on this
 * list is fast whether it is indexed or not. §7 asks whether the design *holds*,
 * so the defaults model one busy campus year: ~2,000 accounts and a general
 * channel with tens of thousands of messages in it. A collection scan is
 * invisible at 30 rows and obvious at 60,000, and the point of an audit is to see
 * it before the pilot rather than after launch.
 */
const SCALE = {
  users: int(process.env.AUDIT_USERS, 2000),
  listings: int(process.env.AUDIT_LISTINGS, 4000),
  messages: int(process.env.AUDIT_MESSAGES, 60000),
  sessions: int(process.env.AUDIT_SESSIONS, 12000),
};

const REPEATS = int(process.env.AUDIT_REPEATS, 5);

/** Page depth the "deep page" cases ask for. Page 50 of a channel at limit 30. */
const DEEP_PAGE = int(process.env.AUDIT_DEEP_PAGE, 50);
const MESSAGE_LIMIT = 30;
const LISTING_LIMIT = 20;

// ---------------------------------------------------------------------------
// Deterministic pseudo-randomness
// ---------------------------------------------------------------------------

/**
 * A seeded generator, so two runs of this script produce the same dataset and the
 * same numbers. An audit whose figures move when nothing changed is an audit
 * nobody can use to justify a decision. mulberry32 — small, fast, good enough for
 * generating filler.
 */
const makeRandom = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

let rand = makeRandom(20260824);
const pick = (list) => list[Math.floor(rand() * list.length)];
const between = (min, max) => min + Math.floor(rand() * (max - min + 1));

const BRANCHES = ["CSE", "ECE", "MECH", "CIVIL", "CHEM", "BIOTECH", "EE", "IT"];
const TAGS = [
  "python", "javascript", "react", "nodejs", "dsa", "algorithms", "c++", "java",
  "machine-learning", "sql", "mongodb", "git", "linux", "matlab", "autocad",
  "thermodynamics", "circuits", "verilog", "statistics", "calculus", "physics",
  "public-speaking", "resume", "interview-prep", "figma", "docker",
];
const CHANNEL_TAXONOMY = [
  { name: "Lending", slug: "lending", kind: "LEND" },
  { name: "Borrowing", slug: "borrowing", kind: "BORROW" },
  { name: "Lost", slug: "lost", kind: "LOST" },
  { name: "Found", slug: "found", kind: "FOUND" },
  { name: "General", slug: "general", kind: "GENERAL" },
];

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

/**
 * Raw `collection.insertMany`, deliberately bypassing Mongoose.
 *
 * Model-level `create()` would run validators, the `pre('save')` bcrypt hook, and
 * cast every field — around ten minutes of bcrypt for 2,000 users, to produce
 * password hashes no query in this audit reads. The audit measures query plans,
 * and a plan does not care how a document was written.
 */
const insertInChunks = async (collection, docs, chunk = 5000) => {
  for (let i = 0; i < docs.length; i += chunk) {
    await collection.insertMany(docs.slice(i, i + chunk), { ordered: false });
  }
};

const seed = async () => {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;

  console.log(`Seeding ${SCALE.users} users…`);
  const users = Array.from({ length: SCALE.users }, (_, i) => {
    // Half the accounts have completed something, so the leaderboard's
    // eligibility filter has a realistic amount of work to do rather than
    // matching everything or nothing.
    const taught = rand() < 0.35 ? between(1, 25) : 0;
    const taken = rand() < 0.4 ? between(1, 15) : 0;
    const ratings = taught ? between(0, taught) : 0;

    return {
      _id: new mongoose.Types.ObjectId(),
      name: `Audit Student ${i}`,
      email: `audit${i}@thapar.edu`,
      // A constant string, not a hash: nothing here logs in.
      password: "$2a$10$auditauditauditauditauditauditauditauditauditauditau",
      handle: `audit-student-${i}`,
      avatar: "",
      university: "Thapar Institute",
      branch: pick(BRANCHES),
      department: "",
      year: between(1, 5),
      role: "USER",
      skillsOffered: Array.from({ length: between(0, 4) }, () => pick(TAGS)),
      skillsWanted: Array.from({ length: between(0, 4) }, () => pick(TAGS)),
      pointsBalance: 20 + taught * 10 - taken * 5 + between(0, 40),
      sessionsTaught: taught,
      sessionsTaken: taken,
      uniqueMenteeCount: taught ? between(1, taught) : 0,
      bonusPointsEarned: taught ? Math.min(30, between(0, taught) * 3) : 0,
      clarityScoreSum: ratings * between(3, 5),
      clarityScoreCount: ratings,
      refreshToken: null,
      createdAt: new Date(now - between(1, 400) * day),
      updatedAt: new Date(now),
    };
  });
  await insertInChunks(User.collection, users);

  console.log("Seeding channels…");
  const channels = CHANNEL_TAXONOMY.map((channel) => ({
    _id: new mongoose.Types.ObjectId(),
    ...channel,
    description: `${channel.name} channel`,
    isActive: true,
    createdAt: new Date(now - 400 * day),
    updatedAt: new Date(now),
  }));
  await Channel.collection.insertMany(channels);

  /**
   * Messages, deliberately skewed.
   *
   * 70% land in `general`. A uniform spread across five channels would understate
   * the problem being measured: deep paging only hurts in the channel that
   * actually has history, and averaging that channel with four quiet ones hides
   * exactly the case the pilot will hit.
   */
  console.log(`Seeding ${SCALE.messages} messages…`);
  const general = channels.find((c) => c.slug === "general");
  const others = channels.filter((c) => c.slug !== "general");
  const messages = Array.from({ length: SCALE.messages }, (_, i) => {
    const channel = rand() < 0.7 ? general : pick(others);
    return {
      // Explicit and monotonic: `_id` is the cursor under test, so its ordering
      // has to match insertion order for the cursor cases to mean anything.
      _id: new mongoose.Types.ObjectId(),
      channelId: channel._id,
      senderId: users[i % users.length]._id,
      content: `Audit message ${i} — ${pick(TAGS)} question`,
      attachments: [],
      createdAt: new Date(now - (SCALE.messages - i) * 60000),
      updatedAt: new Date(now - (SCALE.messages - i) * 60000),
    };
  });
  await insertInChunks(Message.collection, messages);

  console.log(`Seeding ${SCALE.listings} listings…`);
  const listings = Array.from({ length: SCALE.listings }, (_, i) => {
    const tags = Array.from({ length: between(1, 4) }, () => pick(TAGS));
    return {
      _id: new mongoose.Types.ObjectId(),
      ownerId: users[i % users.length]._id,
      title: `Learn ${tags[0]} from scratch (${i})`,
      description: `A hands-on walkthrough of ${tags.join(", ")} for ${pick(BRANCHES)} students.`,
      tags,
      mode: pick(["ONLINE", "IN_PERSON", "EITHER"]),
      // A few soft-deleted, so `isActive` is a filter that removes something.
      isActive: rand() > 0.08,
      createdAt: new Date(now - between(1, 300) * day),
      updatedAt: new Date(now),
    };
  });
  await insertInChunks(SkillListing.collection, listings);

  console.log(`Seeding ${SCALE.sessions} sessions…`);
  const statuses = [
    SESSION_STATUS.COMPLETED,
    SESSION_STATUS.COMPLETED,
    SESSION_STATUS.REQUESTED,
    SESSION_STATUS.ACCEPTED,
    SESSION_STATUS.DECLINED,
    SESSION_STATUS.CANCELLED,
  ];
  const sessions = Array.from({ length: SCALE.sessions }, () => {
    const status = pick(statuses);
    const requestedAt = new Date(now - between(1, 200) * day);
    const completed = status === SESSION_STATUS.COMPLETED;
    return {
      _id: new mongoose.Types.ObjectId(),
      listingId: pick(listings)._id,
      teacherId: pick(users)._id,
      learnerId: pick(users)._id,
      skill: pick(TAGS),
      message: "",
      status,
      teacherConfirmed: completed,
      learnerConfirmed: completed,
      requestedAt,
      acceptedAt: status === SESSION_STATUS.REQUESTED ? null : requestedAt,
      completedAt: completed ? new Date(requestedAt.getTime() + day) : null,
      settledAt: completed ? new Date(requestedAt.getTime() + day) : null,
      pointsAwarded: completed ? 10 : 0,
      pointsDeducted: completed ? 5 : 0,
      bonusApplied: false,
      pairSessionIndex: completed ? 1 : 0,
      createdAt: requestedAt,
      updatedAt: requestedAt,
    };
  });
  await insertInChunks(Session.collection, sessions);

  return { users, channels, listings, general };
};

// ---------------------------------------------------------------------------
// Index visibility
// ---------------------------------------------------------------------------

/**
 * Indexes each collection had at the end of Phase 1, recreated so a "before" case
 * runs against the planner options that actually existed then.
 *
 * Read out of `git show HEAD:server/src/models/*.js`, not from memory. Names are
 * MongoDB's own defaults for those key patterns, so the "before" and "after" sets
 * can overlap where Phase 2 kept an index unchanged.
 */
const PHASE1_INDEXES = [
  { collection: "messages", name: "channelId_1_createdAt_1", key: { channelId: 1, createdAt: 1 } },
  { collection: "skilllistings", name: "tags_1_isActive_1", key: { tags: 1, isActive: 1 } },
  { collection: "skilllistings", name: "ownerId_1_createdAt_-1", key: { ownerId: 1, createdAt: -1 } },
];

const db = () => mongoose.connection.db;

const indexNames = async (collection) =>
  (await db().collection(collection).indexes()).map((index) => index.name);

/**
 * Make exactly `visible` visible to the planner, and hide every other index.
 *
 * `_id_` is never touched: MongoDB refuses to hide it, and every plan is allowed
 * to fall back to it anyway. Hiding is used rather than dropping so the run is
 * reversible and a mistake costs no index rebuild.
 */
const showOnly = async (collection, visible) => {
  const names = await indexNames(collection);
  for (const name of names) {
    if (name === "_id_") continue;
    await db().command({
      collMod: collection,
      index: { name, hidden: !visible.includes(name) },
    });
  }
};

const unhideAll = async (collection) => {
  const names = await indexNames(collection);
  for (const name of names) {
    if (name === "_id_") continue;
    await db().command({ collMod: collection, index: { name, hidden: false } });
  }
};

// ---------------------------------------------------------------------------
// Explain parsing
// ---------------------------------------------------------------------------

/** Flatten a winning plan into a readable stage chain, branching `$or` plans. */
const stageChain = (stage) => {
  if (!stage) return "?";
  const children = stage.inputStages ?? (stage.inputStage ? [stage.inputStage] : []);
  if (children.length === 0) return stage.stage;
  if (children.length === 1) return `${stage.stage} ← ${stageChain(children[0])}`;
  return `${stage.stage} ← [${children.map(stageChain).join(" | ")}]`;
};

/** Does the plan sort in memory rather than reading the sort order off an index? */
const hasBlockingSort = (stage) => {
  if (!stage) return false;
  if (stage.stage === "SORT") return true;
  const children = stage.inputStages ?? (stage.inputStage ? [stage.inputStage] : []);
  return children.some(hasBlockingSort);
};

/** Every index the winning plan touches, for the report's "index used" column. */
const indexesUsed = (stage, found = new Set()) => {
  if (!stage) return found;
  if (stage.indexName) found.add(stage.indexName);
  const children = stage.inputStages ?? (stage.inputStage ? [stage.inputStage] : []);
  children.forEach((child) => indexesUsed(child, found));
  return found;
};

const summarise = (explain) => {
  // Three shapes reach here. `find().explain()` returns the plan at the top
  // level; `aggregate().option({explain:true})` returns an array whose single
  // element nests the same thing under `stages[0].$cursor`.
  const root = Array.isArray(explain) ? explain[0] : explain;
  const planner = root?.queryPlanner ?? root?.stages?.[0]?.$cursor?.queryPlanner;
  const stats = root?.executionStats ?? root?.stages?.[0]?.$cursor?.executionStats;
  const winning = planner?.winningPlan?.queryPlan ?? planner?.winningPlan;

  if (!stats) {
    // Better to fail the audit than to print a row of nulls that reads like a
    // measurement. This fired once already, on `countDocuments().explain()`,
    // which resolves to an empty object rather than a plan.
    throw new Error(
      `explain() returned no executionStats — shape was ${JSON.stringify(explain).slice(0, 200)}`
    );
  }

  return {
    nReturned: stats.nReturned ?? null,
    keysExamined: stats.totalKeysExamined ?? null,
    docsExamined: stats.totalDocsExamined ?? null,
    ms: stats.executionTimeMillis ?? null,
    plan: stageChain(winning),
    blockingSort: hasBlockingSort(winning),
    indexes: [...indexesUsed(winning)],
  };
};

/**
 * Explain a count the way the application actually issues it.
 *
 * `Model.find(...).countDocuments().explain()` resolves to an empty object —
 * Mongoose has no explain path for that helper — so an earlier version of this
 * script reported the two count cases as rows of nulls. `countDocuments` is
 * `$match` + `$count` underneath, so running that aggregation explains the same
 * work the application does.
 */
const explainCount = (model, filter) =>
  model.aggregate([{ $match: filter }, { $count: "n" }]).option({ explain: true }).exec();

/**
 * Run one case `REPEATS` times and keep the median wall-clock.
 *
 * The plan-shape numbers are identical every run, so the first result supplies
 * them; only `ms` is aggregated, and it is reported as a median because a single
 * timing on a laptop is mostly noise about what else the machine was doing.
 */
const measure = async (explainFn) => {
  const runs = [];
  for (let i = 0; i < REPEATS; i += 1) {
    runs.push(summarise(await explainFn()));
  }
  const times = runs.map((run) => run.ms).sort((a, b) => a - b);
  return { ...runs[0], ms: times[Math.floor(times.length / 2)], msRuns: times };
};

// ---------------------------------------------------------------------------
// The cases
// ---------------------------------------------------------------------------

const ELIGIBLE_EXPR = {
  $expr: { $gt: [{ $add: ["$sessionsTaught", "$sessionsTaken"] }, 0] },
};
const RANK_SORT = {
  pointsBalance: -1,
  uniqueMenteeCount: -1,
  sessionsTaught: -1,
  createdAt: 1,
};

const buildCases = ({ channels, general, listings, inboxTeacherId }) => {
  const busyChannel = general._id;
  const skip = (DEEP_PAGE - 1) * MESSAGE_LIMIT;
  const sampleTag = "python";

  return [
    // -------------------------------------------------------------------
    // 1. Channel messages — the surface P3-01 changed
    // -------------------------------------------------------------------
    {
      group: "Channel messages",
      case: `page 1 (limit ${MESSAGE_LIMIT})`,
      before: {
        label: "offset — Phase 1",
        collection: "messages",
        visible: ["channelId_1_createdAt_1"],
        explain: () =>
          Message.find({ channelId: busyChannel })
            .sort({ createdAt: -1 })
            .limit(MESSAGE_LIMIT)
            .explain("executionStats"),
      },
      after: {
        label: "cursor — P3-01",
        collection: "messages",
        visible: ["channelId_1__id_-1"],
        explain: () =>
          Message.find({ channelId: busyChannel })
            .sort({ _id: -1 })
            .limit(MESSAGE_LIMIT + 1)
            .explain("executionStats"),
      },
    },
    {
      group: "Channel messages",
      case: `page ${DEEP_PAGE} (skip ${skip})`,
      note:
        "The offset case is the whole argument for P3-01: the work grows with depth, " +
        "the cursor case does not.",
      before: {
        label: "offset — Phase 1",
        collection: "messages",
        visible: ["channelId_1_createdAt_1"],
        explain: () =>
          Message.find({ channelId: busyChannel })
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(MESSAGE_LIMIT)
            .explain("executionStats"),
      },
      after: {
        label: "cursor — P3-01",
        collection: "messages",
        visible: ["channelId_1__id_-1"],
        // The cursor a client would hold after paging that far back. Derived from
        // the data rather than invented, so the query is one a real client makes.
        explain: async () => {
          const anchor = await Message.find({ channelId: busyChannel })
            .sort({ _id: -1 })
            .skip(skip)
            .limit(1)
            .select("_id")
            .lean();
          return Message.find({ channelId: busyChannel, _id: { $lt: anchor[0]._id } })
            .sort({ _id: -1 })
            .limit(MESSAGE_LIMIT + 1)
            .explain("executionStats");
        },
      },
    },
    {
      group: "Channel messages",
      case: "total count per page",
      note:
        "Phase 1 returned `totalMessages`, so every page paid for a count of the " +
        "whole channel. P3-01 drops it for `hasMore`, which the extra-row trick " +
        "answers for free — hence 0 examined: there is no second query left to run.",
      before: {
        label: "countDocuments — Phase 1",
        collection: "messages",
        visible: ["channelId_1_createdAt_1"],
        explain: () => explainCount(Message, { channelId: busyChannel }),
      },
      after: {
        label: "hasMore via limit+1 — P3-01",
        collection: "messages",
        visible: ["channelId_1__id_-1"],
        explain: null, // No query at all. Reported as such rather than as a zero.
      },
    },

    // -------------------------------------------------------------------
    // 2. Listings browse — P2-06's index set, audited here
    // -------------------------------------------------------------------
    {
      group: "Listings browse",
      case: "default (active, newest first)",
      before: {
        label: "Phase 1 indexes",
        collection: "skilllistings",
        visible: ["isActive_1_createdAt_-1", "tags_1_isActive_1", "ownerId_1_createdAt_-1"],
        explain: () =>
          SkillListing.find({ isActive: true })
            .sort({ createdAt: -1 })
            .limit(LISTING_LIMIT)
            .explain("executionStats"),
      },
      after: {
        label: "P2-06 indexes",
        collection: "skilllistings",
        visible: [
          "isActive_1_createdAt_-1",
          "isActive_1_tags_1_createdAt_-1",
          "isActive_1_mode_1_createdAt_-1",
          "ownerId_1_isActive_1_createdAt_-1",
        ],
        explain: () =>
          SkillListing.find({ isActive: true })
            .sort({ createdAt: -1 })
            .limit(LISTING_LIMIT)
            .explain("executionStats"),
      },
    },
    {
      group: "Listings browse",
      case: `tag filter (tag=${sampleTag})`,
      note:
        "Phase 1 had two indexes and neither did both halves of this query. " +
        "`{tags, isActive}` finds the tag but cannot supply `createdAt` order; " +
        "`{isActive, createdAt}` supplies the order but knows nothing about tags. " +
        "The planner picked the second and filtered tags out of the stream, which " +
        "is why the measured cost is documents read and discarded rather than an " +
        "in-memory sort. P2-06's key does both jobs in one index.",
      before: {
        label: "Phase 1 indexes",
        collection: "skilllistings",
        visible: ["isActive_1_createdAt_-1", "tags_1_isActive_1", "ownerId_1_createdAt_-1"],
        explain: () =>
          SkillListing.find({ isActive: true, tags: sampleTag })
            .sort({ createdAt: -1 })
            .limit(LISTING_LIMIT)
            .explain("executionStats"),
      },
      after: {
        label: "P2-06 indexes",
        collection: "skilllistings",
        visible: [
          "isActive_1_createdAt_-1",
          "isActive_1_tags_1_createdAt_-1",
          "isActive_1_mode_1_createdAt_-1",
          "ownerId_1_isActive_1_createdAt_-1",
        ],
        explain: () =>
          SkillListing.find({ isActive: true, tags: sampleTag })
            .sort({ createdAt: -1 })
            .limit(LISTING_LIMIT)
            .explain("executionStats"),
      },
    },
    {
      group: "Listings browse",
      case: "mode filter (mode=ONLINE)",
      before: {
        label: "Phase 1 indexes",
        collection: "skilllistings",
        visible: ["isActive_1_createdAt_-1", "tags_1_isActive_1", "ownerId_1_createdAt_-1"],
        explain: () =>
          SkillListing.find({ isActive: true, mode: "ONLINE" })
            .sort({ createdAt: -1 })
            .limit(LISTING_LIMIT)
            .explain("executionStats"),
      },
      after: {
        label: "P2-06 indexes",
        collection: "skilllistings",
        visible: [
          "isActive_1_createdAt_-1",
          "isActive_1_tags_1_createdAt_-1",
          "isActive_1_mode_1_createdAt_-1",
          "ownerId_1_isActive_1_createdAt_-1",
        ],
        explain: () =>
          SkillListing.find({ isActive: true, mode: "ONLINE" })
            .sort({ createdAt: -1 })
            .limit(LISTING_LIMIT)
            .explain("executionStats"),
      },
    },
    {
      group: "Listings search",
      case: 'term search (q="python")',
      note:
        "Phase 1 matched `title` with a case-insensitive regex, which no index can " +
        "serve, and could not see tags or descriptions at all. P2-06 replaced it " +
        "with the weighted `listing_search` text index.",
      before: {
        label: "regex on title — Phase 1",
        collection: "skilllistings",
        visible: ["isActive_1_createdAt_-1", "tags_1_isActive_1", "ownerId_1_createdAt_-1"],
        explain: () =>
          SkillListing.find({ isActive: true, title: { $regex: "python", $options: "i" } })
            .sort({ createdAt: -1 })
            .limit(LISTING_LIMIT)
            .explain("executionStats"),
      },
      after: {
        label: "$text — P2-06",
        collection: "skilllistings",
        visible: ["isActive_1_createdAt_-1", "listing_search"],
        explain: () =>
          SkillListing.find({ isActive: true, $text: { $search: "python" } })
            .limit(LISTING_LIMIT)
            .explain("executionStats"),
      },
    },

    // -------------------------------------------------------------------
    // 3. Leaderboard — P2-02's snapshot rebuild
    // -------------------------------------------------------------------
    {
      group: "Leaderboard",
      case: "snapshot rebuild (top 500)",
      note:
        "Rebuilt at most once per LEADERBOARD_CACHE_MS, but it reads the user " +
        "table, so it is the one query here whose cost scales with total signups " +
        "rather than with a page. Read the cold-start row below before treating " +
        "the ratio here as the whole story.",
      before: {
        label: "no rank index",
        collection: "users",
        visible: ["email_1", "handle_1"],
        explain: () =>
          User.find(ELIGIBLE_EXPR).sort(RANK_SORT).limit(500).explain("executionStats"),
      },
      after: {
        label: "P2-02 rank index",
        collection: "users",
        visible: [
          "email_1",
          "handle_1",
          "pointsBalance_-1_uniqueMenteeCount_-1_sessionsTaught_-1_createdAt_1",
        ],
        explain: () =>
          User.find(ELIGIBLE_EXPR).sort(RANK_SORT).limit(500).explain("executionStats"),
      },
    },
    {
      group: "Leaderboard",
      case: "snapshot rebuild — cold start (few eligible)",
      note:
        "The case the pilot actually launches into, and the reason the row above " +
        "is not the whole story. `$expr` is not an indexable predicate: the index " +
        "supplies the *sort*, and eligibility is then evaluated on each document " +
        "fetched. The top row looks free only because points and eligibility " +
        "correlate — a student with points has taught — so the filter rejects " +
        "almost nothing near the top of the board. When few accounts are eligible, " +
        "the same plan walks the whole index looking for 500 rows it will never " +
        "find. Modelled with a threshold few seeded users clear, which is the same " +
        "plan against a low-selectivity filter.",
      before: {
        label: "no rank index",
        collection: "users",
        visible: ["email_1", "handle_1"],
        explain: () =>
          User.find({ $expr: { $gt: [{ $add: ["$sessionsTaught", "$sessionsTaken"] }, 30] } })
            .sort(RANK_SORT)
            .limit(500)
            .explain("executionStats"),
      },
      after: {
        label: "P2-02 rank index",
        collection: "users",
        visible: [
          "email_1",
          "handle_1",
          "pointsBalance_-1_uniqueMenteeCount_-1_sessionsTaught_-1_createdAt_1",
        ],
        explain: () =>
          User.find({ $expr: { $gt: [{ $add: ["$sessionsTaught", "$sessionsTaken"] }, 30] } })
            .sort(RANK_SORT)
            .limit(500)
            .explain("executionStats"),
      },
    },
    {
      group: "Leaderboard",
      case: "eligible count",
      note:
        "`countDocuments` on the same `$expr`, run alongside every rebuild to give " +
        "`totalRanked` a denominator.",
      before: {
        label: "no rank index",
        collection: "users",
        visible: ["email_1", "handle_1"],
        explain: () => explainCount(User, ELIGIBLE_EXPR),
      },
      after: {
        label: "P2-02 rank index",
        collection: "users",
        visible: [
          "email_1",
          "handle_1",
          "pointsBalance_-1_uniqueMenteeCount_-1_sessionsTaught_-1_createdAt_1",
        ],
        explain: () => explainCount(User, ELIGIBLE_EXPR),
      },
    },

    // -------------------------------------------------------------------
    // 4. Session inbox — not named in the criteria, but the hottest pilot path
    // -------------------------------------------------------------------
    {
      group: "Session inbox",
      case: "requests to me (REQUESTED, newest first)",
      note:
        "Every notification the pilot sends drives a student here, so it is polled " +
        "harder than anything the criteria name. Included to confirm the P1-06 " +
        "index actually serves it. Run against the busiest mentor in the seeded " +
        "data rather than an arbitrary account — an inbox with nothing in it " +
        "measures nothing.",
      before: {
        label: "no inbox index",
        collection: "sessions",
        visible: [],
        explain: () =>
          Session.find({ teacherId: inboxTeacherId, status: SESSION_STATUS.REQUESTED })
            .sort({ requestedAt: -1 })
            .limit(20)
            .explain("executionStats"),
      },
      after: {
        label: "P1-06 inbox index",
        collection: "sessions",
        visible: ["teacherId_1_status_1_requestedAt_-1"],
        explain: () =>
          Session.find({ teacherId: inboxTeacherId, status: SESSION_STATUS.REQUESTED })
            .sort({ requestedAt: -1 })
            .limit(20)
            .explain("executionStats"),
      },
    },
  ];
};

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const ratio = (side) => {
  if (!side || side.skipped) return "—";
  if (!side.nReturned) return "—";
  return (side.docsExamined / side.nReturned).toFixed(1);
};

const cell = (side) => {
  if (!side) return "—";
  if (side.skipped) return "no query";
  return `${side.keysExamined}k / ${side.docsExamined}d → ${side.nReturned}`;
};

const printReport = (results) => {
  let lastGroup = null;
  for (const result of results) {
    if (result.group !== lastGroup) {
      console.log(`\n\x1b[1m${result.group}\x1b[0m`);
      lastGroup = result.group;
    }
    console.log(`  ${result.case}`);
    for (const side of ["before", "after"]) {
      const data = result[side];
      if (!data) continue;
      const flag = data.blockingSort ? " \x1b[33m[in-memory SORT]\x1b[0m" : "";
      const plan = data.skipped ? "—" : data.plan;
      console.log(
        `    ${side === "before" ? "before" : "after "}  ${data.label.padEnd(26)} ` +
          `${cell(data).padEnd(28)} ratio ${ratio(data).padStart(6)}  ${data.ms ?? "—"}ms  ${plan}${flag}`
      );
    }
  }
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const run = async () => {
  let memoryServer = null;
  let uri = process.env.MONGODB_URI;

  if (!uri) {
    const { MongoMemoryServer } = await import("mongodb-memory-server");
    console.log("Starting ephemeral MongoDB…");
    memoryServer = await MongoMemoryServer.create({ instance: { dbName: "universe_audit" } });
    uri = memoryServer.getUri();
  }

  await mongoose.connect(uri);
  console.log(`Connected: ${mongoose.connection.name}`);

  // A previous run's data would make the numbers meaningless.
  for (const model of [User, Message, Channel, SkillListing, Session]) {
    await model.collection.deleteMany({});
  }

  const fixtures = await seed();

  /**
   * The mentor with the most pending requests.
   *
   * Picked from the data rather than hardcoded to `users[0]`: an earlier version
   * used an arbitrary account, which happened to have an empty inbox, so the case
   * reported `nReturned: 0` and proved nothing about the index.
   */
  const [busiest] = await Session.aggregate([
    { $match: { status: SESSION_STATUS.REQUESTED } },
    { $group: { _id: "$teacherId", n: { $sum: 1 } } },
    { $sort: { n: -1 } },
    { $limit: 1 },
  ]);
  fixtures.inboxTeacherId = busiest?._id ?? fixtures.users[0]._id;
  console.log(`Busiest inbox: ${busiest?.n ?? 0} pending requests`);

  // Build the schema-declared indexes first — `syncIndexes` drops anything the
  // schemas do not declare, which would take the Phase 1 set with it.
  console.log("Building indexes…");
  for (const model of [User, Message, Channel, SkillListing, Session]) {
    await model.syncIndexes();
  }
  for (const legacy of PHASE1_INDEXES) {
    await db().collection(legacy.collection).createIndex(legacy.key, { name: legacy.name });
  }

  const version = (await db().admin().serverInfo()).version;
  console.log(`MongoDB ${version}\n`);

  const cases = buildCases(fixtures);
  const results = [];

  for (const testCase of cases) {
    const row = { group: testCase.group, case: testCase.case, note: testCase.note ?? null };

    for (const side of ["before", "after"]) {
      const spec = testCase[side];
      if (!spec) continue;

      if (!spec.explain) {
        row[side] = { label: spec.label, skipped: true };
        continue;
      }

      await showOnly(spec.collection, spec.visible);
      row[side] = { label: spec.label, ...(await measure(spec.explain)) };
      await unhideAll(spec.collection);
    }

    results.push(row);
  }

  printReport(results);

  const output = {
    generatedAt: new Date().toISOString(),
    mongodb: version,
    scale: SCALE,
    repeats: REPEATS,
    deepPage: DEEP_PAGE,
    messageLimit: MESSAGE_LIMIT,
    listingLimit: LISTING_LIMIT,
    note:
      "keysExamined/docsExamined/nReturned are deterministic properties of the plan. " +
      "ms is the median of `repeats` runs on an in-memory server and is indicative only.",
    results,
  };

  const outPath = path.join(REPO_ROOT, "docs", "scale-audit.json");
  await writeFile(outPath, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`\nRaw numbers written to ${path.relative(REPO_ROOT, outPath)}`);

  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop({ doCleanup: true });
};

run().catch(async (error) => {
  console.error("\nAudit failed:", error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
