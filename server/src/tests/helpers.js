import request from "supertest";
import app from "../app.js";
import User from "../models/User.js";
import Channel from "../models/Channel.js";
import Message from "../models/Message.js";
import Session from "../models/Session.js";
import SkillListing from "../models/SkillListing.js";
import PointsTransaction from "../models/PointsTransaction.js";
import PairStat from "../models/PairStat.js";
import ItemPost from "../models/ItemPost.js";
import SessionFeedback from "../models/SessionFeedback.js";
import Notification from "../models/Notification.js";
import { clearSnapshot } from "../services/leaderboard.service.js";

let counter = 0;

/** Register a student and hand back their token and profile. */
export const registerUser = async (overrides = {}) => {
  counter += 1;

  const payload = {
    name: `Student ${counter}`,
    email: `student${counter}@university.edu`,
    password: "securepassword123",
    branch: "Computer Science",
    year: 3,
    ...overrides,
  };

  const res = await request(app).post("/api/v1/auth/register").send(payload);

  if (res.status !== 201) {
    throw new Error(`registerUser failed: ${res.status} ${JSON.stringify(res.body)}`);
  }

  return {
    token: res.body.accessToken,
    refreshToken: res.body.refreshToken,
    user: res.body.user,
    id: res.body.user.id,
    payload,
  };
};

/** `Authorization` header for a token. */
export const auth = (token) => ({ Authorization: `Bearer ${token}` });

/**
 * Wipe per-test state.
 *
 * PointsTransaction and SessionFeedback deliberately refuse `deleteMany` at the
 * model layer, so they are cleared through the native collection — the only way to
 * remove a row is to bypass Mongoose entirely, which is exactly the property those
 * models are meant to have.
 *
 * The leaderboard snapshot is dropped too. It is a process-level cache with a
 * five-minute TTL, so without this a test would rank users left over from the
 * previous one (P2-02).
 */
export const clearData = async () => {
  await Promise.all([
    User.deleteMany({}),
    Message.deleteMany({}),
    Session.deleteMany({}),
    SkillListing.deleteMany({}),
    PairStat.deleteMany({}),
    ItemPost.deleteMany({}),
    Notification.deleteMany({}),
  ]);
  await PointsTransaction.collection.deleteMany({});
  await SessionFeedback.collection.deleteMany({});
  clearSnapshot();
  counter = 0;
};

/** Look up a seeded channel by slug. */
export const channelBySlug = async (slug) => {
  const channel = await Channel.findOne({ slug }).lean();
  if (!channel) throw new Error(`Channel not seeded: ${slug}`);
  return channel;
};

/**
 * Drive a session all the way to COMPLETED: request → accept → both confirm.
 * Returns the final response body.
 */
export const completeSession = async ({ teacher, learner, skill = "python", listingId }) => {
  const created = await request(app)
    .post("/api/v1/sessions")
    .set(auth(learner.token))
    .send(listingId ? { listingId } : { teacherId: teacher.id, skill });

  if (created.status !== 201) {
    throw new Error(`session request failed: ${created.status} ${JSON.stringify(created.body)}`);
  }

  const sessionId = created.body.session._id;

  await request(app).post(`/api/v1/sessions/${sessionId}/accept`).set(auth(teacher.token));
  await request(app).post(`/api/v1/sessions/${sessionId}/confirm`).set(auth(teacher.token));

  const final = await request(app)
    .post(`/api/v1/sessions/${sessionId}/confirm`)
    .set(auth(learner.token));

  return { sessionId, body: final.body };
};

/** Read a user's current balance straight from the database. */
export const balanceOf = async (userId) => {
  const user = await User.findById(userId).select("pointsBalance").lean();
  return user?.pointsBalance ?? null;
};

/**
 * Register a student and make them an ADMIN.
 *
 * The role is flipped in the database rather than by re-issuing a token, because
 * `authMiddleware` resolves the user on every request and reads the role from the
 * row — the token only carries an id.
 */
export const registerAdmin = async (overrides = {}) => {
  const admin = await registerUser(overrides);
  await User.updateOne({ _id: admin.id }, { $set: { role: "ADMIN" } });
  return admin;
};

/** Submit a clarity rating as the learner (P2-05). */
export const rateSession = async ({ sessionId, learner, clarity = 5, comment }) =>
  request(app)
    .post(`/api/v1/sessions/${sessionId}/feedback`)
    .set(auth(learner.token))
    .send({ clarity, ...(comment ? { comment } : {}) });

/** Publish a listing as `owner` and return the created row. */
export const createListing = async ({ owner, title = "Intro to Python", tags = [], mode }) => {
  const res = await request(app)
    .post("/api/v1/listings")
    .set(auth(owner.token))
    .send({ title, tags, ...(mode ? { mode } : {}) });

  if (res.status !== 201) {
    throw new Error(`createListing failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.listing;
};
