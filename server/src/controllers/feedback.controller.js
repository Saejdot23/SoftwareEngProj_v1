import Session, { SESSION_STATUS } from "../models/Session.js";
import SessionFeedback from "../models/SessionFeedback.js";
import User from "../models/User.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { notifyFeedbackReceived } from "../services/notification.service.js";

/**
 * Clarity feedback on a completed session (P2-05).
 *
 * The §6.2 clarity score has to be a number to be averaged, which is why this is
 * a 1–5 rating on a structured row and not a chat message. Rules, all enforced
 * server-side:
 *
 *  - Only the **learner** rates, and only the **teacher** is rated. Clarity of
 *    explanation is a property of the teaching, so the party who received it is
 *    the one positioned to score it (docs/METRICS.md §4).
 *  - Only after `COMPLETED`. Rating a session that has not happened would measure
 *    an expectation, not an experience.
 *  - Exactly one rating per session, held by a unique index — otherwise a mentor's
 *    mean could be moved by resubmission.
 */

/**
 * POST /sessions/:sessionId/feedback
 *
 * Body `{ clarity: 1..5, comment? }`.
 */
export const submitFeedback = asyncHandler(async (req, res) => {
  const { sessionId } = req.params;
  const { clarity, comment } = req.body;

  const session = await Session.findById(sessionId).lean();
  if (!session) {
    throw new ApiError(404, "Session not found");
  }

  const isLearner = String(session.learnerId) === String(req.user._id);
  const isTeacher = String(session.teacherId) === String(req.user._id);

  if (!isLearner && !isTeacher) {
    throw new ApiError(403, "You are not a party to this session");
  }
  if (isTeacher) {
    throw new ApiError(
      403,
      "Clarity is rated by the learner. You cannot rate a session you taught."
    );
  }
  if (session.status !== SESSION_STATUS.COMPLETED) {
    throw new ApiError(
      400,
      `You can rate a session once it is completed — this one is ${session.status}.`
    );
  }

  let feedback;
  try {
    feedback = await SessionFeedback.create({
      sessionId,
      learnerId: session.learnerId,
      teacherId: session.teacherId,
      clarity,
      comment,
    });
  } catch (error) {
    // The unique index on sessionId is what actually enforces one-per-session; a
    // pre-check would be a race. 11000 means the rating already exists.
    if (error?.code === 11000) {
      throw new ApiError(409, "You have already rated this session, and a rating cannot be changed");
    }
    throw error;
  }

  // Denormalised mean inputs (P2-05). Atomic increments, and safe to denormalise
  // because a feedback row can never be edited or withdrawn.
  await User.updateOne(
    { _id: session.teacherId },
    { $inc: { clarityScoreSum: feedback.clarity, clarityScoreCount: 1 } }
  );

  await notifyFeedbackReceived(session, feedback);

  res.status(201).json({
    success: true,
    message: "Thanks — this feeds the clarity score on their profile.",
    feedback,
  });
});

/**
 * GET /sessions/:sessionId/feedback
 *
 * Either party may read it: the learner to see what they submitted, the teacher to
 * see how they were rated. A third party may not.
 */
export const getSessionFeedback = asyncHandler(async (req, res) => {
  const { sessionId } = req.params;

  const session = await Session.findById(sessionId).select("teacherId learnerId").lean();
  if (!session) {
    throw new ApiError(404, "Session not found");
  }

  const isParty =
    String(session.learnerId) === String(req.user._id) ||
    String(session.teacherId) === String(req.user._id);

  if (!isParty) {
    throw new ApiError(403, "You are not a party to this session");
  }

  const feedback = await SessionFeedback.findOne({ sessionId })
    .populate("learnerId", "name handle avatar")
    .lean();

  res.status(200).json({ success: true, feedback: feedback ?? null });
});

/**
 * GET /users/:userId/feedback — a mentor's ratings.
 *
 * Comments are returned without the rater's identity attached. A learner who wrote
 * "explained too fast" should not have to weigh that against being identified to
 * the person they are about to ask for another session — anonymity is what keeps
 * the §6.2 clarity signal honest rather than polite.
 */
export const getMentorFeedback = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const { page = 1, limit = 20 } = req.query;
  const skip = (page - 1) * limit;

  const [rows, total, teacher] = await Promise.all([
    SessionFeedback.find({ teacherId: userId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("sessionId", "skill completedAt")
      .lean(),
    SessionFeedback.countDocuments({ teacherId: userId }),
    User.findById(userId).select("name handle clarityScoreSum clarityScoreCount").lean(),
  ]);

  if (!teacher) {
    throw new ApiError(404, "User not found");
  }

  res.status(200).json({
    success: true,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    totalRatings: total,
    clarityScore: teacher.clarityScoreCount
      ? Math.round((teacher.clarityScoreSum / teacher.clarityScoreCount) * 10) / 10
      : null,
    ratings: rows.map((row) => ({
      id: row._id,
      clarity: row.clarity,
      comment: row.comment,
      skill: row.sessionId?.skill ?? null,
      createdAt: row.createdAt,
    })),
  });
});
