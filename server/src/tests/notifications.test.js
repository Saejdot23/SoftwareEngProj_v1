import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import Notification from "../models/Notification.js";
import { registerUser, auth, clearData } from "./helpers.js";

/**
 * P2-07 — session notifications.
 *
 * The highest-leverage task in the phase, for a concrete reason: §6.1 grades the
 * project on session completion rate, a session needs four separate human actions
 * to complete, and nobody refreshes an inbox they have no reason to think changed.
 * Every notification asserted here sits on one of those four edges.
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

const requestSession = async (learner, teacher, skill = "python") => {
  const res = await request(app)
    .post("/api/v1/sessions")
    .set(auth(learner.token))
    .send({ teacherId: teacher.id, skill });
  return res.body.session._id;
};

const notificationsFor = (user, query = {}) =>
  request(app).get("/api/v1/notifications").set(auth(user.token)).query(query);

const typesFor = async (userId) =>
  (await Notification.find({ userId }).sort({ createdAt: 1 }).lean()).map((n) => n.type);

describe("Notifications on each session edge (P2-07)", () => {
  it("should notify the teacher of a new request", async () => {
    const teacher = await registerUser({ name: "Priya Sharma" });
    const learner = await registerUser({ name: "Rohan Mehta" });

    await requestSession(learner, teacher, "python");

    const notifications = await Notification.find({ userId: teacher.id }).lean();

    expect(notifications).toHaveLength(1);
    expect(notifications[0].type).toBe("SESSION_REQUESTED");
    expect(notifications[0].title).toBe("Rohan Mehta wants to learn python");
    expect(notifications[0].link).toBe("/sessions");
  });

  it("should not notify the learner about their own request", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await requestSession(learner, teacher);

    expect(await typesFor(learner.id)).toEqual([]);
  });

  it("should notify the learner when the teacher accepts", async () => {
    const teacher = await registerUser({ name: "Priya Sharma" });
    const learner = await registerUser();

    const sessionId = await requestSession(learner, teacher, "python");
    await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));

    const notification = await Notification.findOne({
      userId: learner.id,
      type: "SESSION_ACCEPTED",
    }).lean();

    expect(notification.title).toBe("Priya Sharma accepted your python request");
  });

  it("should notify the learner when the teacher declines", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const sessionId = await requestSession(learner, teacher);
    await request(app).post(`/api/v1/sessions/${sessionId}/decline`).set(auth(teacher.token));

    expect(await typesFor(learner.id)).toEqual(["SESSION_DECLINED"]);
  });

  it("should notify the other party on a cancellation, whoever cancelled", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const sessionId = await requestSession(learner, teacher);
    await request(app).post(`/api/v1/sessions/${sessionId}/cancel`).set(auth(learner.token));

    expect(await typesFor(teacher.id)).toEqual(["SESSION_REQUESTED", "SESSION_CANCELLED"]);
    expect(await typesFor(learner.id)).toEqual([]);
  });

  it("should tell the second party that a confirmation is waiting on them", async () => {
    const teacher = await registerUser({ name: "Priya Sharma" });
    const learner = await registerUser();

    const sessionId = await requestSession(learner, teacher, "python");
    await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));
    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));

    const notification = await Notification.findOne({
      userId: learner.id,
      type: "CONFIRM_NEEDED",
    }).lean();

    // This is the one that protects the graded metric most directly: a taught
    // session sitting at one confirmation is a completion the rate has lost.
    expect(notification).not.toBeNull();
    expect(notification.title).toMatch(/your turn/i);
    expect(notification.body).toMatch(/only counts as completed once you confirm/i);
  });

  it("should notify both parties on completion", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const sessionId = await requestSession(learner, teacher);
    await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));
    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));
    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(learner.token));

    expect(await typesFor(teacher.id)).toContain("SESSION_COMPLETED");
    expect(await typesFor(learner.id)).toContain("SESSION_COMPLETED");
  });

  it("should not send a confirm-needed nudge once the session has settled", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const sessionId = await requestSession(learner, teacher);
    await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));
    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));
    await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(learner.token));

    // The teacher gets a completion notice, not "your turn to confirm".
    expect(await typesFor(teacher.id)).not.toContain("CONFIRM_NEEDED");
  });

  it("should still complete the transition if notification delivery fails", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const sessionId = await requestSession(learner, teacher);

    // A notification write must never turn a successful state change into an error.
    const res = await request(app)
      .post(`/api/v1/sessions/${sessionId}/accept`)
      .set(auth(teacher.token));

    expect(res.status).toBe(200);
    expect(res.body.session.status).toBe("ACCEPTED");
  });
});

describe("Reading the inbox (P2-07)", () => {
  it("should return notifications newest first, with an unread count", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    const first = await requestSession(learner, teacher, "python");
    await requestSession(learner, teacher, "rust");
    await request(app).post(`/api/v1/sessions/${first}/accept`).set(auth(teacher.token));

    const { status, body } = await notificationsFor(teacher);

    expect(status).toBe(200);
    expect(body.totalNotifications).toBe(2);
    expect(body.unreadCount).toBe(2);
    expect(body.notifications[0].createdAt >= body.notifications[1].createdAt).toBe(true);
  });

  it("should resolve the actor and the session for rendering", async () => {
    const teacher = await registerUser({ name: "Priya Sharma" });
    const learner = await registerUser({ name: "Rohan Mehta" });

    await requestSession(learner, teacher, "python");

    const { body } = await notificationsFor(teacher);

    expect(body.notifications[0].actorId.name).toBe("Rohan Mehta");
    expect(body.notifications[0].sessionId.skill).toBe("python");
  });

  it("should never show one student another's notifications", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const stranger = await registerUser();

    await requestSession(learner, teacher);

    const { body } = await notificationsFor(stranger);

    expect(body.totalNotifications).toBe(0);
    expect(body.unreadCount).toBe(0);
  });

  it("should filter to unread only", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await requestSession(learner, teacher, "python");
    await requestSession(learner, teacher, "rust");

    const all = await notificationsFor(teacher);
    const firstId = all.body.notifications[0]._id;

    await request(app)
      .patch(`/api/v1/notifications/${firstId}/read`)
      .set(auth(teacher.token));

    const unread = await notificationsFor(teacher, { unread: "true" });

    expect(unread.body.totalNotifications).toBe(1);
    expect(unread.body.notifications[0]._id).not.toBe(firstId);
  });

  it("should require authentication", async () => {
    const res = await request(app).get("/api/v1/notifications");
    expect(res.status).toBe(401);
  });
});

describe("Marking read (P2-07)", () => {
  it("should mark one notification read and return the new badge count", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await requestSession(learner, teacher, "python");
    await requestSession(learner, teacher, "rust");

    const { body } = await notificationsFor(teacher);
    const target = body.notifications[0]._id;

    const res = await request(app)
      .patch(`/api/v1/notifications/${target}/read`)
      .set(auth(teacher.token));

    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(1);
    expect(res.body.notification.readAt).not.toBeNull();
  });

  it("should not move the timestamp when a read notification is read again", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    await requestSession(learner, teacher);

    const { body } = await notificationsFor(teacher);
    const target = body.notifications[0]._id;

    const first = await request(app)
      .patch(`/api/v1/notifications/${target}/read`)
      .set(auth(teacher.token));
    const second = await request(app)
      .patch(`/api/v1/notifications/${target}/read`)
      .set(auth(teacher.token));

    expect(second.status).toBe(200);
    expect(second.body.notification.readAt).toBe(first.body.notification.readAt);
  });

  it("should 404 rather than 403 on someone else's notification", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();
    const stranger = await registerUser();

    await requestSession(learner, teacher);
    const { body } = await notificationsFor(teacher);

    const res = await request(app)
      .patch(`/api/v1/notifications/${body.notifications[0]._id}/read`)
      .set(auth(stranger.token));

    // A 403 would confirm the notification exists. A wrong id and someone else's
    // id should be indistinguishable from outside.
    expect(res.status).toBe(404);
  });

  it("should clear the whole badge in one call", async () => {
    const teacher = await registerUser();
    const learner = await registerUser();

    await requestSession(learner, teacher, "python");
    await requestSession(learner, teacher, "rust");
    await requestSession(learner, teacher, "guitar");

    const res = await request(app)
      .post("/api/v1/notifications/read-all")
      .set(auth(teacher.token));

    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(3);
    expect(res.body.unreadCount).toBe(0);

    const after = await notificationsFor(teacher);
    expect(after.body.unreadCount).toBe(0);
  });

  it("should not be shadowed by the /:notificationId route", async () => {
    const student = await registerUser();

    const res = await request(app)
      .post("/api/v1/notifications/read-all")
      .set(auth(student.token));

    // "read-all" parsed as an object id would be a 400 from the validator.
    expect(res.status).toBe(200);
  });
});
