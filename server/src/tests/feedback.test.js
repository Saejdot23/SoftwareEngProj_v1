import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";
import SessionFeedback from "../models/SessionFeedback.js";
import Notification from "../models/Notification.js";
import { registerUser, auth, clearData, completeSession, rateSession } from "./helpers.js";

/**
 * P2-05 — 1–5 clarity feedback capture.
 *
 * The §6.2 clarity score is a mean, so the input has to be a comparable number
 * and the row has to be un-editable — otherwise a mentor's average can be moved
 * after it was counted. Both properties are asserted here.
 */

beforeAll(async () => {
  await connectDB();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

/** A completed session, ready to be rated. */
const completed = async () => {
  const teacher = await registerUser();
  const learner = await registerUser();
  const { sessionId } = await completeSession({ teacher, learner, skill: "python" });
  return { teacher, learner, sessionId };
};

describe("Submitting feedback (P2-05)", () => {
  it("should accept a 1–5 rating from the learner", async () => {
    const { learner, sessionId } = await completed();

    const res = await rateSession({ sessionId, learner, clarity: 4, comment: "Clear and patient" });

    expect(res.status).toBe(201);
    expect(res.body.feedback.clarity).toBe(4);
    expect(res.body.feedback.comment).toBe("Clear and patient");
  });

  it("should accept a rating with no comment", async () => {
    const { learner, sessionId } = await completed();

    const res = await rateSession({ sessionId, learner, clarity: 3 });

    expect(res.status).toBe(201);
    expect(res.body.feedback.comment).toBe("");
  });

  it("should reject a rating outside 1–5", async () => {
    const { learner, sessionId } = await completed();

    for (const clarity of [0, 6, -1, 99]) {
      const res = await rateSession({ sessionId, learner, clarity });
      expect(res.status).toBe(400);
    }
  });

  it("should reject a fractional rating", async () => {
    const { learner, sessionId } = await completed();

    const res = await rateSession({ sessionId, learner, clarity: 4.5 });

    expect(res.status).toBe(400);
  });

  it("should require a rating", async () => {
    const { learner, sessionId } = await completed();

    const res = await request(app)
      .post(`/api/v1/sessions/${sessionId}/feedback`)
      .set(auth(learner.token))
      .send({ comment: "Only a comment" });

    expect(res.status).toBe(400);
  });
});

describe("Who may rate whom (P2-05)", () => {
  it("should refuse the teacher — clarity is rated by the learner", async () => {
    const { teacher, sessionId } = await completed();

    const res = await request(app)
      .post(`/api/v1/sessions/${sessionId}/feedback`)
      .set(auth(teacher.token))
      .send({ clarity: 5 });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/rated by the learner/i);
  });

  it("should refuse a third party", async () => {
    const { sessionId } = await completed();
    const stranger = await registerUser();

    const res = await rateSession({ sessionId, learner: stranger, clarity: 1 });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/not a party/i);
  });

  it("should refuse a session that has not completed", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const created = await request(app)
      .post("/api/v1/sessions")
      .set(auth(learner.token))
      .send({ teacherId: teacher.id, skill: "python" });

    const res = await rateSession({ sessionId: created.body.session._id, learner, clarity: 5 });

    // Rating a session that has not happened would measure an expectation.
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/completed/i);
  });

  it("should 404 an unknown session", async () => {
    const learner = await registerUser();

    const res = await rateSession({
      sessionId: "0123456789abcdef01234567",
      learner,
      clarity: 5,
    });

    expect(res.status).toBe(404);
  });
});

describe("One rating per session (P2-05)", () => {
  it("should refuse a second rating on the same session", async () => {
    const { learner, sessionId } = await completed();

    const first = await rateSession({ sessionId, learner, clarity: 5 });
    const second = await rateSession({ sessionId, learner, clarity: 1 });

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(second.body.message).toMatch(/already rated/i);
  });

  it("should not let a second attempt move the mentor's mean", async () => {
    const { teacher, learner, sessionId } = await completed();

    await rateSession({ sessionId, learner, clarity: 5 });
    await rateSession({ sessionId, learner, clarity: 1 });

    const row = await User.findById(teacher.id).lean();

    expect(row.clarityScoreCount).toBe(1);
    expect(row.clarityScoreSum).toBe(5);
  });

  it("should refuse every mutation path on a stored rating", async () => {
    const { learner, sessionId } = await completed();
    await rateSession({ sessionId, learner, clarity: 3 });

    const row = await SessionFeedback.findOne({ sessionId });

    // An average is only defensible if the rows behind it cannot be rewritten.
    await expect(
      SessionFeedback.updateOne({ _id: row._id }, { $set: { clarity: 5 } })
    ).rejects.toThrow(/append-only/);

    await expect(
      SessionFeedback.findOneAndUpdate({ _id: row._id }, { $set: { clarity: 5 } })
    ).rejects.toThrow(/append-only/);

    row.clarity = 5;
    await expect(row.save()).rejects.toThrow(/append-only/);
  });
});

describe("The mentor's clarity score (P2-05)", () => {
  it("should accumulate a mean across sessions", async () => {
    const teacher = await registerUser();
    const learnerA = await registerUser();
    const learnerB = await registerUser();

    const first = await completeSession({ teacher, learner: learnerA, skill: "a" });
    const second = await completeSession({ teacher, learner: learnerB, skill: "b" });

    await rateSession({ sessionId: first.sessionId, learner: learnerA, clarity: 5 });
    await rateSession({ sessionId: second.sessionId, learner: learnerB, clarity: 4 });

    const res = await request(app)
      .get(`/api/v1/users/${teacher.id}`)
      .set(auth(learnerA.token));

    expect(res.body.user.clarityScore).toBe(4.5);
    expect(res.body.user.clarityRatings).toBe(2);
  });

  it("should be null rather than zero for an unrated mentor", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await completeSession({ teacher, learner });

    const res = await request(app)
      .get(`/api/v1/users/${teacher.id}`)
      .set(auth(learner.token));

    // 0 is not on a 1–5 scale, and would read as the worst possible score.
    expect(res.body.user.clarityScore).toBeNull();
    expect(res.body.user.clarityRatings).toBe(0);
  });

  it("should list a mentor's ratings without identifying the raters", async () => {
    const { teacher, learner, sessionId } = await completed();
    await rateSession({ sessionId, learner, clarity: 2, comment: "Went too fast for me" });

    const res = await request(app)
      .get(`/api/v1/users/${teacher.id}/feedback`)
      .set(auth(teacher.token));

    expect(res.status).toBe(200);
    expect(res.body.clarityScore).toBe(2);
    expect(res.body.ratings[0].comment).toBe("Went too fast for me");

    // Anonymity is what keeps the signal honest rather than polite: a learner
    // should not have to weigh candour against being identified to the person
    // they may want to ask for another session.
    const serialised = JSON.stringify(res.body);
    expect(serialised).not.toContain(learner.id);
    expect(serialised).not.toContain(learner.payload.name);
  });
});

describe("Feedback visibility and notification (P2-05, P2-07)", () => {
  it("should let either party read the session's rating", async () => {
    const { teacher, learner, sessionId } = await completed();
    await rateSession({ sessionId, learner, clarity: 5 });

    const asTeacher = await request(app)
      .get(`/api/v1/sessions/${sessionId}/feedback`)
      .set(auth(teacher.token));
    const asLearner = await request(app)
      .get(`/api/v1/sessions/${sessionId}/feedback`)
      .set(auth(learner.token));

    expect(asTeacher.body.feedback.clarity).toBe(5);
    expect(asLearner.body.feedback.clarity).toBe(5);
  });

  it("should refuse a third party reading it", async () => {
    const { learner, sessionId } = await completed();
    const stranger = await registerUser();
    await rateSession({ sessionId, learner, clarity: 5 });

    const res = await request(app)
      .get(`/api/v1/sessions/${sessionId}/feedback`)
      .set(auth(stranger.token));

    expect(res.status).toBe(403);
  });

  it("should return null rather than 404 when nothing has been submitted", async () => {
    const { teacher, sessionId } = await completed();

    const res = await request(app)
      .get(`/api/v1/sessions/${sessionId}/feedback`)
      .set(auth(teacher.token));

    expect(res.status).toBe(200);
    expect(res.body.feedback).toBeNull();
  });

  it("should notify the mentor that they were rated", async () => {
    const { teacher, learner, sessionId } = await completed();
    await rateSession({ sessionId, learner, clarity: 4 });

    const notification = await Notification.findOne({
      userId: teacher.id,
      type: "FEEDBACK_RECEIVED",
    }).lean();

    expect(notification).not.toBeNull();
    expect(notification.title).toMatch(/4\/5/);
  });
});
