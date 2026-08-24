import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import Session from "../models/Session.js";
import ItemPost from "../models/ItemPost.js";
import Channel from "../models/Channel.js";
import { runSeed } from "../scripts/seed.js";
import { computeMetrics, COMPLETION_RATE_TARGET } from "../services/metrics.service.js";
import { POINTS } from "../config/points.js";
import {
  registerUser,
  registerAdmin,
  auth,
  clearData,
  completeSession,
  channelBySlug,
  rateSession,
} from "./helpers.js";

/**
 * P2-04 / P2-10 — the metric formulas.
 *
 * Every assertion here corresponds to a formula written down in
 * `docs/METRICS.md` **before** the engine was built. That ordering was the
 * requirement (§10 names measurement ambiguity as a risk), and these tests are
 * what make it checkable: if the code and the document disagree, one of them is
 * wrong and this suite says so.
 */

beforeAll(async () => {
  await connectDB();
  // The channel-activity metric groups by item kind, which needs the canonical
  // taxonomy present (ADR-002). Each suite runs in its own ephemeral database.
  await Channel.deleteMany({});
  await runSeed();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

/** Open a request without answering it. */
const requestOnly = async (learner, teacher, skill = "python") => {
  const res = await request(app)
    .post("/api/v1/sessions")
    .set(auth(learner.token))
    .send({ teacherId: teacher.id, skill });
  return res.body.session._id;
};

describe("Completion rate — the §6.1 primary metric (P2-04)", () => {
  it("should be COMPLETED ÷ REQUESTED over the cohort", async () => {
    const teacher = await registerUser();
    const learners = [await registerUser(), await registerUser(), await registerUser()];

    // Two of four requests complete.
    await completeSession({ teacher, learner: learners[0], skill: "a" });
    await completeSession({ teacher, learner: learners[1], skill: "b" });
    await requestOnly(learners[2], teacher, "c");
    await requestOnly(learners[2], teacher, "d");

    const { primary } = await computeMetrics();

    expect(primary.requested).toBe(4);
    expect(primary.completed).toBe(2);
    expect(primary.completionRate).toBe(0.5);
  });

  it("should carry the §6.1 target and say whether it was met", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    const { primary } = await computeMetrics();

    expect(primary.target).toBe(COMPLETION_RATE_TARGET);
    expect(primary.completionRate).toBe(1);
    expect(primary.meetsTarget).toBe(true);
  });

  it("should report a miss as a miss", async () => {
    const teacher = await registerUser();
    const learnerA = await registerUser();
    const learnerB = await registerUser();

    await completeSession({ teacher, learner: learnerA, skill: "a" });
    await requestOnly(learnerB, teacher, "b");
    await requestOnly(learnerB, teacher, "c");

    const { primary } = await computeMetrics();

    expect(primary.completionRate).toBeCloseTo(0.3333, 3);
    expect(primary.meetsTarget).toBe(false);
  });

  it("should be null, not zero, on an empty window", async () => {
    const { primary } = await computeMetrics();

    // Zero requests is an absence of measurement. Reporting 0% would understate
    // the platform in exactly the period before anything launched.
    expect(primary.requested).toBe(0);
    expect(primary.completionRate).toBeNull();
    expect(primary.meetsTarget).toBeNull();
  });

  it("should never exceed 1, even when a session completes inside a window it was requested before", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const { sessionId } = await completeSession({ teacher, learner });

    // Requested last month, completed today — the case that breaks the naive
    // "completions in window ÷ requests in window" framing.
    const lastMonth = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await Session.updateOne({ _id: sessionId }, { $set: { requestedAt: lastMonth } });

    const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { primary } = await computeMetrics({ from });

    expect(primary.requested).toBe(0);
    expect(primary.completionRate).toBeNull();
    // The completion is still reported — as an activity count, clearly labelled,
    // never as the rate's numerator.
    expect(primary.completedInWindow).toBe(1);
  });

  it("should respect an explicit window on requestedAt", async () => {
    const teacher = await registerUser();
    const learnerA = await registerUser();
    const learnerB = await registerUser();

    const older = await completeSession({ teacher, learner: learnerA, skill: "old" });
    await completeSession({ teacher, learner: learnerB, skill: "new" });

    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    await Session.updateOne({ _id: older.sessionId }, { $set: { requestedAt: twoWeeksAgo } });

    const from = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { primary } = await computeMetrics({ from });

    expect(primary.requested).toBe(1);
  });
});

describe("The supporting funnel (P2-04)", () => {
  it("should break the cohort down by outcome", async () => {
    const teacher = await registerUser();
    const learners = [await registerUser(), await registerUser(), await registerUser()];

    await completeSession({ teacher, learner: learners[0], skill: "a" });

    const declined = await requestOnly(learners[1], teacher, "b");
    await request(app).post(`/api/v1/sessions/${declined}/decline`).set(auth(teacher.token));

    const cancelled = await requestOnly(learners[2], teacher, "c");
    await request(app).post(`/api/v1/sessions/${cancelled}/cancel`).set(auth(learners[2].token));

    await requestOnly(learners[1], teacher, "d");

    const { primary } = await computeMetrics();

    expect(primary.funnel).toMatchObject({
      requested: 4,
      completed: 1,
      declined: 1,
      cancelled: 1,
      stillOpen: 1,
    });
    expect(primary.funnel.declineRate).toBe(0.25);
  });

  it("should count a session that was taught but only half confirmed", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const sessionId = await requestOnly(learner, teacher);
    await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));
    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));

    const { primary } = await computeMetrics();

    // This is a lost completion, not a failed one — the number P2-07 exists to
    // drive to zero, and the reason a low completion rate needs this alongside it.
    expect(primary.funnel.halfConfirmed).toBe(1);
    expect(primary.completionRate).toBe(0);
  });

  it("should count acceptance even for a session that was later cancelled", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const sessionId = await requestOnly(learner, teacher);
    await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));
    await request(app).post(`/api/v1/sessions/${sessionId}/cancel`).set(auth(learner.token));

    const { primary } = await computeMetrics();

    // acceptanceRate reads acceptedAt, which a later cancellation does not unset.
    expect(primary.funnel.accepted).toBe(1);
    expect(primary.funnel.acceptanceRate).toBe(1);
    expect(primary.funnel.cancelled).toBe(1);
  });

  it("should report latency medians from the transition timestamps", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    const { primary } = await computeMetrics();

    expect(primary.latency.medianHoursToAccept).toBeGreaterThanOrEqual(0);
    expect(primary.latency.medianHoursToComplete).toBeGreaterThanOrEqual(0);
  });

  it("should report null latency when nothing was accepted", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await requestOnly(learner, teacher);

    const { primary } = await computeMetrics();

    expect(primary.latency.medianHoursToAccept).toBeNull();
  });
});

describe("Unique mentee reach — §6.2 (P2-04)", () => {
  it("should be the mean distinct learners per active mentor", async () => {
    const mentorA = await registerUser();
    const mentorB = await registerUser();
    const learners = [await registerUser(), await registerUser(), await registerUser()];

    // A reaches three, B reaches one → mean 2.
    await completeSession({ teacher: mentorA, learner: learners[0], skill: "a" });
    await completeSession({ teacher: mentorA, learner: learners[1], skill: "b" });
    await completeSession({ teacher: mentorA, learner: learners[2], skill: "c" });
    await completeSession({ teacher: mentorB, learner: learners[0], skill: "d" });

    const { secondary } = await computeMetrics();

    expect(secondary.uniqueMenteeReach.activeMentors).toBe(2);
    expect(secondary.uniqueMenteeReach.uniqueMenteeReach).toBe(2);
    expect(secondary.uniqueMenteeReach.maxReach).toBe(3);
  });

  it("should count distinct learners, so repeats do not inflate reach", async () => {
    const mentor = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher: mentor, learner, skill: "a" });
    await completeSession({ teacher: mentor, learner, skill: "b" });
    await completeSession({ teacher: mentor, learner, skill: "c" });

    const { secondary } = await computeMetrics();

    // Three sessions, one learner: reach is 1. Same property the bonus pays for.
    expect(secondary.uniqueMenteeReach.uniqueMenteeReach).toBe(1);
    expect(secondary.uniqueMenteeReach.totalCompletedSessions).toBe(3);
  });

  it("should count reach across branches, ignoring blank ones", async () => {
    const mentor = await registerUser();
    const cs = await registerUser({ branch: "Computer Science" });
    const ece = await registerUser({ branch: "Electronics" });
    const blank = await registerUser({ branch: "" });

    await completeSession({ teacher: mentor, learner: cs, skill: "a" });
    await completeSession({ teacher: mentor, learner: ece, skill: "b" });
    await completeSession({ teacher: mentor, learner: blank, skill: "c" });

    const { secondary } = await computeMetrics();

    // Three learners, two named branches. A mentor who reached a student who left
    // the field blank has not reached a branch called "".
    expect(secondary.uniqueMenteeReach.uniqueMenteeReach).toBe(3);
    expect(secondary.uniqueMenteeReach.meanBranchReach).toBe(2);
  });

  it("should be null when no mentor was active", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await requestOnly(learner, teacher);

    const { secondary } = await computeMetrics();

    expect(secondary.uniqueMenteeReach.activeMentors).toBe(0);
    expect(secondary.uniqueMenteeReach.uniqueMenteeReach).toBeNull();
  });
});

describe("Channel resolution rate — §6.2 (P2-04)", () => {
  const post = async (author, slug, title) => {
    const channel = await channelBySlug(slug);
    const res = await request(app)
      .post(`/api/v1/channels/${channel._id}/items`)
      .set(auth(author.token))
      .send({ title });
    return res.body.item._id;
  };

  it("should be resolved ÷ posted, per item type", async () => {
    const student = await registerUser();

    const lentA = await post(student, "lending", "Scientific calculator");
    await post(student, "lending", "Drafting set");
    const lost = await post(student, "lost", "Blue water bottle");

    await request(app).patch(`/api/v1/items/${lentA}/resolve`).set(auth(student.token));
    await request(app).patch(`/api/v1/items/${lost}/resolve`).set(auth(student.token));

    const { secondary } = await computeMetrics();
    const byKind = secondary.channelActivity.byKind;

    expect(byKind.LENDING).toMatchObject({ posted: 2, resolved: 1, resolutionRate: 0.5 });
    expect(byKind.LOST).toMatchObject({ posted: 1, resolved: 1, resolutionRate: 1 });
    expect(secondary.channelActivity.overallResolutionRate).toBeCloseTo(0.6667, 3);
  });

  it("should report null for a type with no posts, rather than zero", async () => {
    const student = await registerUser();
    await post(student, "lending", "Calculator");

    const { secondary } = await computeMetrics();

    expect(secondary.channelActivity.byKind.FOUND).toMatchObject({
      posted: 0,
      resolutionRate: null,
    });
  });

  it("should keep lost and found separate, which is why ADR-002 split the channels", async () => {
    const student = await registerUser();

    const lost = await post(student, "lost", "Left my ID card somewhere");
    await post(student, "found", "Found an ID card by the library");

    await request(app).patch(`/api/v1/items/${lost}/resolve`).set(auth(student.token));

    const { byKind } = (await computeMetrics()).secondary.channelActivity;

    // The original merged "Lost & Found" channel made both of these unmeasurable.
    expect(byKind.LOST.resolutionRate).toBe(1);
    expect(byKind.FOUND.resolutionRate).toBe(0);
  });

  it("should use the posting date as the cohort, not the resolution date", async () => {
    const student = await registerUser();
    const old = await post(student, "lending", "Old listing");
    await request(app).patch(`/api/v1/items/${old}/resolve`).set(auth(student.token));

    // Written through the native collection: Mongoose's timestamps plugin manages
    // `createdAt` and discards an explicit one in an update, so backdating through
    // the model would silently do nothing and this test would pass for free.
    const lastMonth = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await ItemPost.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(String(old)) },
      { $set: { createdAt: lastMonth } }
    );

    const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { secondary } = await computeMetrics({ from });

    expect(secondary.channelActivity.posted).toBe(0);
  });
});

describe("Clarity score — §6.2 (P2-04)", () => {
  it("should be the mean rating, with the response rate beside it", async () => {
    const teacher = await registerUser();
    const learnerA = await registerUser();
    const learnerB = await registerUser();

    const first = await completeSession({ teacher, learner: learnerA, skill: "a" });
    const second = await completeSession({ teacher, learner: learnerB, skill: "b" });

    await rateSession({ sessionId: first.sessionId, learner: learnerA, clarity: 5 });
    await rateSession({ sessionId: second.sessionId, learner: learnerB, clarity: 4 });

    const { secondary } = await computeMetrics();

    expect(secondary.clarity.clarityScore).toBe(4.5);
    expect(secondary.clarity.responseCount).toBe(2);
    expect(secondary.clarity.responseRate).toBe(1);
    expect(secondary.clarity.distribution).toMatchObject({ 4: 1, 5: 1 });
  });

  it("should report the response rate so a thin sample is visible", async () => {
    const teacher = await registerUser();
    const learners = [await registerUser(), await registerUser(), await registerUser()];

    const rated = await completeSession({ teacher, learner: learners[0], skill: "a" });
    await completeSession({ teacher, learner: learners[1], skill: "b" });
    await completeSession({ teacher, learner: learners[2], skill: "c" });

    await rateSession({ sessionId: rated.sessionId, learner: learners[0], clarity: 5 });

    const { secondary } = await computeMetrics();

    // 5.0 from one response out of three is not the same finding as 5.0 from three.
    expect(secondary.clarity.clarityScore).toBe(5);
    expect(secondary.clarity.responseRate).toBeCloseTo(0.3333, 3);
  });

  it("should be null with no feedback", async () => {
    const { secondary } = await computeMetrics();

    expect(secondary.clarity.clarityScore).toBeNull();
    expect(secondary.clarity.responseCount).toBe(0);
  });
});

describe("Uptime is not computed here (P2-04)", () => {
  it("should return null with a reason and an owner", async () => {
    const { secondary } = await computeMetrics();

    // Reporting a self-measured 100% would be worse than reporting nothing: a
    // database that was unreachable records nothing about having been unreachable.
    expect(secondary.uptime.value).toBeNull();
    expect(secondary.uptime.owner).toBe("P3-04");
    expect(secondary.uptime.reason).toMatch(/external probe/i);
  });
});

describe("Points economy (P2-04)", () => {
  it("should sum minted and burned from the ledger", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    const { economy } = await computeMetrics();
    const seed = POINTS.SIGNUP_SEED_GRANT;

    expect(economy.minted).toBe(2 * seed + POINTS.TEACH_AWARD + POINTS.UNIQUE_LEARNER_BONUS);
    expect(economy.burned).toBe(POINTS.LEARN_COST);
    expect(economy.net).toBe(economy.minted - economy.burned);
    expect(economy.byType.SIGNUP_GRANT.rows).toBe(2);
  });

  it("should show the designed inflation as a positive net", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await completeSession({ teacher, learner });

    const { economy } = await computeMetrics();

    // ADR-003 accepted this. Quantifying it is how P3-10 can say whether balances
    // trended toward meaningless during the pilot.
    expect(economy.net).toBeGreaterThan(0);
  });
});

describe("Every number names its timestamp (P2-04)", () => {
  it("should publish a sources block", async () => {
    const metrics = await computeMetrics();

    // The acceptance criterion is that every number traces to a timestamp from
    // P1-04. This is what makes that checkable rather than merely claimed.
    expect(metrics.sources.completionRate).toMatch(/requestedAt/);
    expect(metrics.sources.completedInWindow).toMatch(/completedAt/);
    expect(metrics.sources.uniqueMenteeReach).toMatch(/completedAt/);
    expect(metrics.sources.channelActivity).toMatch(/createdAt/);
    expect(metrics.sources.clarity).toMatch(/SessionFeedback/);
    expect(metrics.sources.uptime).toMatch(/not application data/);
  });

  it("should state the window it measured", async () => {
    const from = "2026-09-01";
    const to = "2026-10-01";

    const metrics = await computeMetrics({ from, to });

    expect(metrics.window.allTime).toBe(false);
    expect(new Date(metrics.window.from).toISOString()).toBe(new Date(from).toISOString());
    expect(metrics.window.note).toMatch(/inclusive/);
  });
});

describe("Integrity checks (P2-04)", () => {
  it("should pass on healthy data", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await completeSession({ teacher, learner });

    const { integrity } = await computeMetrics();

    expect(integrity.ledgerReconciles.pass).toBe(true);
    expect(integrity.orphanSettlements.pass).toBe(true);
    expect(integrity.bonusCapRespected.pass).toBe(true);
    expect(integrity.negativeBalances.pass).toBe(true);
  });
});

describe("GET /admin/metrics access (P2-04)", () => {
  it("should require a token", async () => {
    const res = await request(app).get("/api/v1/admin/metrics");
    expect(res.status).toBe(401);
  });

  it("should refuse a non-admin", async () => {
    const student = await registerUser();

    const res = await request(app).get("/api/v1/admin/metrics").set(auth(student.token));

    expect(res.status).toBe(403);
  });

  it("should serve the full report to an admin", async () => {
    const admin = await registerAdmin();
    const teacher = await registerUser();
    const learner = await registerUser();

    await completeSession({ teacher, learner });

    const res = await request(app).get("/api/v1/admin/metrics").set(auth(admin.token));

    expect(res.status).toBe(200);
    expect(res.body.primary.completionRate).toBe(1);
    expect(res.body.secondary.uniqueMenteeReach.activeMentors).toBe(1);
    expect(res.body.sources).toBeDefined();
    expect(res.body.generatedAt).toBeDefined();
  });

  it("should accept a window", async () => {
    const admin = await registerAdmin();

    const res = await request(app)
      .get("/api/v1/admin/metrics")
      .query({ from: "2026-09-01", to: "2026-10-01" })
      .set(auth(admin.token));

    expect(res.status).toBe(200);
    expect(res.body.window.allTime).toBe(false);
  });

  it("should reject an unparseable date rather than silently measuring all time", async () => {
    const admin = await registerAdmin();

    const res = await request(app)
      .get("/api/v1/admin/metrics")
      .query({ from: "last tuesday" })
      .set(auth(admin.token));

    // A window silently falling back to all-time would answer a different
    // question than the one asked.
    expect(res.status).toBe(400);
  });

  it("should reject a window that runs backwards", async () => {
    const admin = await registerAdmin();

    const res = await request(app)
      .get("/api/v1/admin/metrics")
      .query({ from: "2026-10-01", to: "2026-09-01" })
      .set(auth(admin.token));

    expect(res.status).toBe(400);
  });
});
