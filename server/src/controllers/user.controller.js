import mongoose from "mongoose";
import User from "../models/User.js";
import PointsTransaction from "../models/PointsTransaction.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { selfProfile, publicProfile, shareSummary } from "../utils/profile.js";
import { getRankFor } from "../services/leaderboard.service.js";
import { isReservedHandle } from "../utils/handle.js";

/** Fields a user is allowed to change about themselves. */
const EDITABLE_FIELDS = [
  "name",
  "avatar",
  "university",
  "branch",
  "year",
  "skillsOffered",
  "skillsWanted",
  "handle",
];

/**
 * PATCH /users/me
 *
 * Whitelisted so a crafted body can't reach `role`, `pointsBalance`, or any
 * counter — those move only through the points engine.
 */
export const updateMe = asyncHandler(async (req, res) => {
  const updates = {};
  for (const field of EDITABLE_FIELDS) {
    if (req.body[field] !== undefined) {
      updates[field] = req.body[field];
    }
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, "No editable fields supplied");
  }

  // A handle is a public URL segment, so it cannot be allowed to shadow a route
  // (ADR-007). Format is checked by the validator; reservation is checked here.
  if (updates.handle && isReservedHandle(updates.handle)) {
    throw new ApiError(409, `"${updates.handle}" is reserved. Pick a different handle.`);
  }

  let user;
  try {
    user = await User.findByIdAndUpdate(req.user._id, { $set: updates }, {
      new: true,
      runValidators: true,
    });
  } catch (error) {
    // Uniqueness is decided by the index, not by a pre-check that would race.
    if (error?.code === 11000 && error?.keyPattern?.handle) {
      throw new ApiError(409, `The handle "${updates.handle}" is already taken.`);
    }
    throw error;
  }

  if (!user) {
    throw new ApiError(404, "User not found");
  }

  res.status(200).json({
    success: true,
    message: "Profile updated",
    user: selfProfile(user),
  });
});

/**
 * GET /users/me/points
 *
 * The user's own ledger history. §5.1 requires transactions be logged for
 * auditability and dispute resolution; this is the surface that makes them
 * visible rather than merely stored.
 */
export const getMyPointsHistory = asyncHandler(async (req, res) => {
  const { page = 1, limit = 30 } = req.query;
  const skip = (page - 1) * limit;

  const [transactions, totalTransactions] = await Promise.all([
    PointsTransaction.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("sessionId", "skill status completedAt pairSessionIndex")
      .lean(),
    PointsTransaction.countDocuments({ userId: req.user._id }),
  ]);

  res.status(200).json({
    success: true,
    page,
    limit,
    totalPages: Math.ceil(totalTransactions / limit),
    totalTransactions,
    balance: req.user.pointsBalance,
    transactions,
  });
});

/** GET /users/:userId — what one signed-in student sees of another. */
export const getUserById = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.userId).lean();
  if (!user) {
    throw new ApiError(404, "User not found");
  }

  res.status(200).json({
    success: true,
    user: publicProfile(user),
  });
});

/**
 * GET /users/:idOrHandle/summary — **unauthenticated** (P2-03, ADR-007).
 *
 * The only public read in the API, and the reason it has to be: a link that
 * "renders when pasted into LinkedIn" is one an anonymous crawler can fetch.
 *
 * The response shape comes from `shareSummary`, which is written out field by
 * field rather than derived from `publicProfile` — so a field added to the
 * signed-in shape can never become world-readable as a side effect. Asserted by
 * test in P2-10.
 */
export const getUserSummary = asyncHandler(async (req, res) => {
  const { idOrHandle } = req.params;

  // A 24-hex string is an id; anything else is a handle. Handles are constrained
  // to start with a letter or digit and be at least 3 characters, so the two
  // spaces can overlap in principle — id first, handle as the fallback.
  const asId = mongoose.isValidObjectId(idOrHandle) ? { _id: idOrHandle } : null;

  const user =
    (asId && (await User.findOne(asId).lean())) ||
    (await User.findOne({ handle: String(idOrHandle).toLowerCase() }).lean());

  if (!user) {
    throw new ApiError(404, "No student found with that handle");
  }

  const { rank, rankOf, approximate } = await getRankFor(user._id);

  res.status(200).json({
    success: true,
    summary: shareSummary(user, { rank, rankOf }),
    rankApproximate: approximate,
  });
});
