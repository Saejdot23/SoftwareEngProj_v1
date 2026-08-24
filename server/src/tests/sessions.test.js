import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import Session from "../models/Session.js";
import User from "../models/User.js";
import { registerUser, auth, clearData } from "./helpers.js";

beforeAll(async () => {
  await connectDB();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

/** Request a session as `learner` from `teacher`. */
const requestSession = (learner, teacher, body = {}) =>
  request(app)
    .post("/api/v1/sessions")
    .set(auth(learner.token))
    .send({ teacherId: teacher.id, skill: "python", ...body });

/** Request and accept, returning the session id. */
const acceptedSession = async (learner, teacher) => {
  const created = await requestSession(learner, teacher);
  const sessionId = created.body.session._id;
  await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));
  return sessionId;
};

describe("Session requests (P1-06)", () => {
  it("should create a REQUESTED session stamped with requestedAt and expiresAt", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const res = await requestSession(learner, teacher, { message: "Free on Thursday?" });

    expect(res.status).toBe(201);
    expect(res.body.session.status).toBe("REQUESTED");
    expect(res.body.session.requestedAt).toBeTruthy();
    expect(res.body.session.expiresAt).toBeTruthy();
    expect(res.body.session.teacherConfirmed).toBe(false);
    expect(res.body.session.learnerConfirmed).toBe(false);
    expect(res.body.session.completedAt).toBeNull();
    expect(res.body.session.settledAt).toBeNull();
    expect(new Date(res.body.session.expiresAt).getTime()).toBeGreaterThan(
      new Date(res.body.session.requestedAt).getTime()
    );
  });

  it("should derive teacher and skill from a listing", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const listing = await request(app)
      .post("/api/v1/listings")
      .set(auth(teacher.token))
      .send({ title: "Soldering basics", tags: ["electronics"] });

    const res = await request(app)
      .post("/api/v1/sessions")
      .set(auth(learner.token))
      .send({ listingId: listing.body.listing._id });

    expect(res.status).toBe(201);
    expect(res.body.session.skill).toBe("Soldering basics");
    expect(String(res.body.session.teacherId._id)).toBe(String(teacher.id));
  });

  it("should refuse a session with yourself", async () => {
    const solo = await registerUser();

    const res = await requestSession(solo, solo);

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("yourself");
  });

  it("should refuse a second open request for the same teacher and skill", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await requestSession(learner, teacher);
    const duplicate = await requestSession(learner, teacher);

    expect(duplicate.status).toBe(409);
    expect(await Session.countDocuments({})).toBe(1);
  });

  it("should require either a listingId or a teacherId", async () => {
    const learner = await registerUser();

    const res = await request(app)
      .post("/api/v1/sessions")
      .set(auth(learner.token))
      .send({ skill: "python" });

    expect(res.status).toBe(400);
  });

  it("should refuse a request the learner cannot afford", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    // §5.1 forbids deducting before completion, so affordability is checked at
    // request time instead — the learner finds out before a mentor invests time.
    await User.updateOne({ _id: learner.id }, { $set: { pointsBalance: 0 } });

    const res = await requestSession(learner, teacher);

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/balance is 0/);
    expect(await Session.countDocuments({})).toBe(0);
  });
});

describe("Session transitions (P1-06)", () => {
  it("should let only the teacher accept", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const created = await requestSession(learner, teacher);
    const sessionId = created.body.session._id;

    const byLearner = await request(app)
      .post(`/api/v1/sessions/${sessionId}/accept`)
      .set(auth(learner.token));
    expect(byLearner.status).toBe(403);

    const byTeacher = await request(app)
      .post(`/api/v1/sessions/${sessionId}/accept`)
      .set(auth(teacher.token));
    expect(byTeacher.status).toBe(200);
    expect(byTeacher.body.session.status).toBe("ACCEPTED");
    expect(byTeacher.body.session.acceptedAt).toBeTruthy();
  });

  it("should refuse to accept twice", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const sessionId = await acceptedSession(learner, teacher);

    const again = await request(app)
      .post(`/api/v1/sessions/${sessionId}/accept`)
      .set(auth(teacher.token));

    expect(again.status).toBe(400);
    expect(again.body.message).toContain("ACCEPTED");
  });

  it("should let only the teacher decline", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const created = await requestSession(learner, teacher);
    const sessionId = created.body.session._id;

    const byLearner = await request(app)
      .post(`/api/v1/sessions/${sessionId}/decline`)
      .set(auth(learner.token));
    expect(byLearner.status).toBe(403);

    const byTeacher = await request(app)
      .post(`/api/v1/sessions/${sessionId}/decline`)
      .set(auth(teacher.token));
    expect(byTeacher.status).toBe(200);
    expect(byTeacher.body.session.status).toBe("DECLINED");
    expect(byTeacher.body.session.declinedAt).toBeTruthy();
  });

  it("should let either party cancel, from REQUESTED or ACCEPTED", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const first = await requestSession(learner, teacher);
    const byLearner = await request(app)
      .post(`/api/v1/sessions/${first.body.session._id}/cancel`)
      .set(auth(learner.token));
    expect(byLearner.status).toBe(200);
    expect(byLearner.body.session.status).toBe("CANCELLED");

    const sessionId = await acceptedSession(learner, teacher);
    const byTeacher = await request(app)
      .post(`/api/v1/sessions/${sessionId}/cancel`)
      .set(auth(teacher.token));
    expect(byTeacher.status).toBe(200);
    expect(byTeacher.body.session.cancelledAt).toBeTruthy();
  });

  it("should keep terminal states terminal", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const created = await requestSession(learner, teacher);
    const sessionId = created.body.session._id;

    await request(app).post(`/api/v1/sessions/${sessionId}/cancel`).set(auth(learner.token));

    const accept = await request(app)
      .post(`/api/v1/sessions/${sessionId}/accept`)
      .set(auth(teacher.token));
    expect(accept.status).toBe(400);

    const confirm = await request(app)
      .post(`/api/v1/sessions/${sessionId}/confirm`)
      .set(auth(teacher.token));
    expect(confirm.status).toBe(400);
  });

  it("should shut out someone who is not a party to the session", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const stranger = await registerUser();
    const sessionId = await acceptedSession(learner, teacher);

    for (const path of ["accept", "decline", "cancel", "confirm"]) {
      const res = await request(app)
        .post(`/api/v1/sessions/${sessionId}/${path}`)
        .set(auth(stranger.token));
      expect(res.status).toBe(403);
    }

    const read = await request(app)
      .get(`/api/v1/sessions/${sessionId}`)
      .set(auth(stranger.token));
    expect(read.status).toBe(403);
  });
});

describe("Both-party confirmation (P1-06)", () => {
  it("should NOT complete when only one party confirms", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const sessionId = await acceptedSession(learner, teacher);

    const res = await request(app)
      .post(`/api/v1/sessions/${sessionId}/confirm`)
      .set(auth(teacher.token));

    expect(res.status).toBe(200);
    expect(res.body.settled).toBe(false);
    expect(res.body.session.status).toBe("ACCEPTED");
    expect(res.body.session.teacherConfirmed).toBe(true);
    expect(res.body.session.learnerConfirmed).toBe(false);
    expect(res.body.session.completedAt).toBeNull();
    expect(res.body.session.settledAt).toBeNull();
  });

  it("should NOT complete when the same party confirms repeatedly", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const sessionId = await acceptedSession(learner, teacher);

    // §10 points-gaming: hammering confirm alone must never reach COMPLETED.
    for (let i = 0; i < 4; i++) {
      const res = await request(app)
        .post(`/api/v1/sessions/${sessionId}/confirm`)
        .set(auth(learner.token));
      expect(res.body.settled).toBe(false);
    }

    const session = await Session.findById(sessionId).lean();
    expect(session.status).toBe("ACCEPTED");
    expect(session.teacherConfirmed).toBe(false);
    expect(session.settledAt).toBeNull();
  });

  it("should not let one party set the other's confirmation flag", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const sessionId = await acceptedSession(learner, teacher);

    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(learner.token));

    const session = await Session.findById(sessionId).lean();
    expect(session.learnerConfirmed).toBe(true);
    expect(session.teacherConfirmed).toBe(false);
    expect(session.learnerConfirmedAt).toBeTruthy();
    expect(session.teacherConfirmedAt).toBeNull();
  });

  it("should complete once both parties confirm", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const sessionId = await acceptedSession(learner, teacher);

    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));
    const res = await request(app)
      .post(`/api/v1/sessions/${sessionId}/confirm`)
      .set(auth(learner.token));

    expect(res.status).toBe(200);
    expect(res.body.settled).toBe(true);
    expect(res.body.session.status).toBe("COMPLETED");
    expect(res.body.session.completedAt).toBeTruthy();
    expect(res.body.session.settledAt).toBeTruthy();
  });

  it("should refuse to confirm a session that was never accepted", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const created = await requestSession(learner, teacher);

    const res = await request(app)
      .post(`/api/v1/sessions/${created.body.session._id}/confirm`)
      .set(auth(teacher.token));

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("REQUESTED");
  });

  it("should answer idempotently when confirming an already-completed session", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const sessionId = await acceptedSession(learner, teacher);

    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));
    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(learner.token));

    const again = await request(app)
      .post(`/api/v1/sessions/${sessionId}/confirm`)
      .set(auth(teacher.token));

    expect(again.status).toBe(200);
    expect(again.body.settled).toBe(false);
    expect(again.body.message).toContain("already completed");
  });
});

describe("Session inbox (P1-06)", () => {
  it("should split requests by role", async () => {
    const alice = await registerUser();
    const bob = await registerUser();

    // Alice learns from Bob, and separately teaches Bob.
    await requestSession(alice, bob, { skill: "python" });
    await requestSession(bob, alice, { skill: "guitar" });

    const asLearner = await request(app)
      .get("/api/v1/sessions?role=learner")
      .set(auth(alice.token));
    expect(asLearner.body.sessions).toHaveLength(1);
    expect(asLearner.body.sessions[0].skill).toBe("python");

    const asTeacher = await request(app)
      .get("/api/v1/sessions?role=teacher")
      .set(auth(alice.token));
    expect(asTeacher.body.sessions).toHaveLength(1);
    expect(asTeacher.body.sessions[0].skill).toBe("guitar");

    const all = await request(app).get("/api/v1/sessions").set(auth(alice.token));
    expect(all.body.sessions).toHaveLength(2);
  });

  it("should filter by status", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await requestSession(learner, teacher, { skill: "python" });
    const second = await requestSession(learner, teacher, { skill: "rust" });
    await request(app)
      .post(`/api/v1/sessions/${second.body.session._id}/accept`)
      .set(auth(teacher.token));

    const accepted = await request(app)
      .get("/api/v1/sessions?status=ACCEPTED")
      .set(auth(learner.token));

    expect(accepted.body.sessions).toHaveLength(1);
    expect(accepted.body.sessions[0].skill).toBe("rust");
  });

  it("should reject an unknown status value", async () => {
    const learner = await registerUser();
    const res = await request(app)
      .get("/api/v1/sessions?status=NONSENSE")
      .set(auth(learner.token));

    expect(res.status).toBe(400);
  });
});
