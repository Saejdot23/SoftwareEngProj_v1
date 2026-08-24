import Session, { SESSION_STATUS, SESSION_TTL_DAYS } from "../models/Session.js";
import SkillListing from "../models/SkillListing.js";
import User from "../models/User.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { PUBLIC_POPULATE_FIELDS } from "../utils/profile.js";
import { settleSession } from "../services/points.service.js";
import { assertPairSessionLimit } from "../services/guards.service.js";
import {
  notifySessionRequested,
  notifySessionAccepted,
  notifySessionDeclined,
  notifySessionCancelled,
  notifyConfirmNeeded,
  notifySessionCompleted,
} from "../services/notification.service.js";
import { POINTS } from "../config/points.js";

/** Load a session with both parties resolved for the response. */
const loadPopulated = (sessionId) =>
  Session.findById(sessionId)
    .populate("teacherId", PUBLIC_POPULATE_FIELDS)
    .populate("learnerId", PUBLIC_POPULATE_FIELDS)
    .populate("listingId", "title tags mode")
    .lean();

/** Resolve the caller's relationship to a session, or reject them. */
const requireParty = (session, userId) => {
  const isTeacher = String(session.teacherId) === String(userId);
  const isLearner = String(session.learnerId) === String(userId);

  if (!isTeacher && !isLearner) {
    throw new ApiError(403, "You are not a party to this session");
  }

  return { isTeacher, isLearner };
};

/**
 * POST /sessions
 *
 * The learner asks. Either give a `listingId` (teacher and skill are taken from
 * it) or a `teacherId` plus `skill` to request straight off a profile.
 */
export const createSessionRequest = asyncHandler(async (req, res) => {
  const { listingId, teacherId: bodyTeacherId, skill: bodySkill, message } = req.body;
  const learnerId = req.user._id;

  let teacherId = bodyTeacherId;
  let skill = bodySkill;
  let listing = null;

  if (listingId) {
    listing = await SkillListing.findById(listingId).lean();
    if (!listing || !listing.isActive) {
      throw new ApiError(404, "Listing not found");
    }
    teacherId = listing.ownerId;
    skill = skill || listing.title;
  }

  if (!teacherId) {
    throw new ApiError(400, "Either listingId or teacherId is required");
  }
  if (!skill) {
    throw new ApiError(400, "skill is required when no listing is supplied");
  }

  if (String(teacherId) === String(learnerId)) {
    throw new ApiError(400, "You cannot request a session with yourself");
  }

  const teacher = await User.findById(teacherId).select("_id").lean();
  if (!teacher) {
    throw new ApiError(404, "Teacher not found");
  }

  // Affordability is checked here, at request time, so the learner finds out now
  // rather than after a teacher has agreed and taught. Deduction still happens
  // only on completion — §5.1 forbids deducting any earlier.
  if (req.user.pointsBalance < POINTS.LEARN_COST) {
    throw new ApiError(
      400,
      `A session costs ${POINTS.LEARN_COST} points and your balance is ${req.user.pointsBalance}. Teach someone to earn more.`
    );
  }

  // One live request per teacher/skill pair, so a learner can't spam a mentor.
  const duplicate = await Session.findOne({
    teacherId,
    learnerId,
    skill,
    status: { $in: [SESSION_STATUS.REQUESTED, SESSION_STATUS.ACCEPTED] },
  }).lean();

  if (duplicate) {
    throw new ApiError(409, "You already have an open request with this teacher for this skill");
  }

  // Per-pair rate limit (ADR-006). Checked here rather than at settlement for the
  // same reason as affordability above: the learner finds out before a mentor
  // invests time. Throws 429 with the date a slot frees up.
  await assertPairSessionLimit(teacherId, learnerId);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  const session = await Session.create({
    listingId: listing?._id ?? null,
    teacherId,
    learnerId,
    skill,
    message,
    status: SESSION_STATUS.REQUESTED,
    requestedAt: now,
    expiresAt,
  });

  // P2-07. A request nobody notices is a request nobody answers, and §6.1 counts
  // that as a failed session.
  await notifySessionRequested(session, req.user);

  res.status(201).json({ success: true, session: await loadPopulated(session._id) });
});

/**
 * GET /sessions
 *
 * The session inbox. `role=teacher` is "requests to me", `role=learner` is
 * "requests I made", default is both.
 */
export const getMySessions = asyncHandler(async (req, res) => {
  const { role = "all", status, page = 1, limit = 20 } = req.query;
  const skip = (page - 1) * limit;
  const userId = req.user._id;

  const filter = {};
  if (role === "teacher") {
    filter.teacherId = userId;
  } else if (role === "learner") {
    filter.learnerId = userId;
  } else {
    filter.$or = [{ teacherId: userId }, { learnerId: userId }];
  }

  if (status) {
    filter.status = status;
  }

  const [sessions, totalSessions] = await Promise.all([
    Session.find(filter)
      .sort({ requestedAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("teacherId", PUBLIC_POPULATE_FIELDS)
      .populate("learnerId", PUBLIC_POPULATE_FIELDS)
      .populate("listingId", "title tags mode")
      .lean(),
    Session.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    page,
    limit,
    totalPages: Math.ceil(totalSessions / limit),
    totalSessions,
    sessions,
  });
});

/** GET /sessions/:sessionId — parties only. */
export const getSession = asyncHandler(async (req, res) => {
  const session = await Session.findById(req.params.sessionId);
  if (!session) {
    throw new ApiError(404, "Session not found");
  }

  requireParty(session, req.user._id);

  res.status(200).json({ success: true, session: await loadPopulated(session._id) });
});

/**
 * Apply a state transition atomically.
 *
 * The expected status is part of the match, not checked beforehand, so two
 * concurrent calls can't both transition the same session.
 */
const transition = async ({ sessionId, from, to, stampField }) => {
  const now = new Date();

  return Session.findOneAndUpdate(
    { _id: sessionId, status: { $in: Array.isArray(from) ? from : [from] } },
    { $set: { status: to, [stampField]: now } },
    { new: true }
  );
};

/** POST /sessions/:sessionId/accept — teacher only, from REQUESTED. */
export const acceptSession = asyncHandler(async (req, res) => {
  const { sessionId } = req.params;

  const session = await Session.findById(sessionId);
  if (!session) throw new ApiError(404, "Session not found");

  const { isTeacher } = requireParty(session, req.user._id);
  if (!isTeacher) {
    throw new ApiError(403, "Only the teacher can accept a request");
  }

  const updated = await transition({
    sessionId,
    from: SESSION_STATUS.REQUESTED,
    to: SESSION_STATUS.ACCEPTED,
    stampField: "acceptedAt",
  });

  if (!updated) {
    throw new ApiError(400, `Cannot accept a session in state ${session.status}`);
  }

  await notifySessionAccepted(updated, req.user);

  res.status(200).json({
    success: true,
    message: "Request accepted",
    session: await loadPopulated(sessionId),
  });
});

/** POST /sessions/:sessionId/decline — teacher only, from REQUESTED. */
export const declineSession = asyncHandler(async (req, res) => {
  const { sessionId } = req.params;

  const session = await Session.findById(sessionId);
  if (!session) throw new ApiError(404, "Session not found");

  const { isTeacher } = requireParty(session, req.user._id);
  if (!isTeacher) {
    throw new ApiError(403, "Only the teacher can decline a request");
  }

  const updated = await transition({
    sessionId,
    from: SESSION_STATUS.REQUESTED,
    to: SESSION_STATUS.DECLINED,
    stampField: "declinedAt",
  });

  if (!updated) {
    throw new ApiError(400, `Cannot decline a session in state ${session.status}`);
  }

  await notifySessionDeclined(updated, req.user);

  res.status(200).json({
    success: true,
    message: "Request declined",
    session: await loadPopulated(sessionId),
  });
});

/** POST /sessions/:sessionId/cancel — either party, from REQUESTED or ACCEPTED. */
export const cancelSession = asyncHandler(async (req, res) => {
  const { sessionId } = req.params;

  const session = await Session.findById(sessionId);
  if (!session) throw new ApiError(404, "Session not found");

  requireParty(session, req.user._id);

  const updated = await transition({
    sessionId,
    from: [SESSION_STATUS.REQUESTED, SESSION_STATUS.ACCEPTED],
    to: SESSION_STATUS.CANCELLED,
    stampField: "cancelledAt",
  });

  if (!updated) {
    throw new ApiError(400, `Cannot cancel a session in state ${session.status}`);
  }

  await notifySessionCancelled(updated, req.user);

  res.status(200).json({
    success: true,
    message: "Session cancelled",
    session: await loadPopulated(sessionId),
  });
});

/**
 * POST /sessions/:sessionId/confirm
 *
 * Each party confirms their own side and nothing else. Completion needs both
 * flags, which is enforced inside the settlement gate rather than here — so one
 * party confirming twice, or two confirming at the same instant, still pays once.
 */
export const confirmSession = asyncHandler(async (req, res) => {
  const { sessionId } = req.params;

  const session = await Session.findById(sessionId);
  if (!session) throw new ApiError(404, "Session not found");

  const { isTeacher } = requireParty(session, req.user._id);

  // Already settled — answer idempotently instead of erroring.
  if (session.status === SESSION_STATUS.COMPLETED) {
    return res.status(200).json({
      success: true,
      message: "Session already completed",
      settled: false,
      session: await loadPopulated(sessionId),
    });
  }

  if (session.status !== SESSION_STATUS.ACCEPTED) {
    throw new ApiError(
      400,
      `Only an accepted session can be confirmed — this one is ${session.status}`
    );
  }

  const flagField = isTeacher ? "teacherConfirmed" : "learnerConfirmed";
  const stampField = isTeacher ? "teacherConfirmedAt" : "learnerConfirmedAt";

  // Matching on `[flagField]: false` keeps a repeat confirmation from
  // re-stamping the timestamp.
  await Session.updateOne(
    { _id: sessionId, status: SESSION_STATUS.ACCEPTED, [flagField]: false },
    { $set: { [flagField]: true, [stampField]: new Date() } }
  );

  // No-op unless both flags are now true.
  const { settled } = await settleSession(sessionId);

  // P2-07. The two branches are the two things that can still go wrong here:
  // either the session settled and both balances moved, or it is now waiting on
  // one person's single click — the `halfConfirmed` figure in docs/METRICS.md §1,
  // and the completion the §6.1 rate loses if nobody nudges them.
  if (settled) {
    await notifySessionCompleted(session);
  } else {
    await notifyConfirmNeeded(session, req.user);
  }

  res.status(200).json({
    success: true,
    message: settled
      ? "Session completed — points settled"
      : "Your confirmation is recorded. Waiting for the other party.",
    settled,
    session: await loadPopulated(sessionId),
  });
});
