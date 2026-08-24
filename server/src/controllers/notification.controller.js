import Notification from "../models/Notification.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";

/**
 * The notification inbox (P2-07).
 *
 * Every read is scoped to `req.user._id` in the query itself rather than checked
 * after loading, so there is no code path on which one student can see another's
 * notifications.
 */

/** GET /notifications — newest first, with the unread count for the bell badge. */
export const getMyNotifications = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, unread } = req.query;
  const skip = (page - 1) * limit;

  const filter = { userId: req.user._id };
  if (unread === "true") {
    filter.readAt = null;
  }

  const [notifications, totalNotifications, unreadCount] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("actorId", "name handle avatar")
      .populate("sessionId", "skill status")
      .lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId: req.user._id, readAt: null }),
  ]);

  res.status(200).json({
    success: true,
    page,
    limit,
    totalPages: Math.ceil(totalNotifications / limit),
    totalNotifications,
    unreadCount,
    notifications,
  });
});

/**
 * PATCH /notifications/:notificationId/read
 *
 * The ownership check is part of the match, so a wrong id and someone else's id
 * are indistinguishable from outside — a 404 either way, rather than a 403 that
 * would confirm the notification exists.
 */
export const markRead = asyncHandler(async (req, res) => {
  const now = new Date();

  const updated = await Notification.findOneAndUpdate(
    { _id: req.params.notificationId, userId: req.user._id },
    // A pipeline update so `readAt` is written only when it is still null —
    // matching on `readAt: null` instead would make re-reading an already-read
    // notification a 404, which it is not.
    [{ $set: { readAt: { $ifNull: ["$readAt", now] } } }],
    { new: true }
  );

  if (!updated) {
    throw new ApiError(404, "Notification not found");
  }

  const unreadCount = await Notification.countDocuments({ userId: req.user._id, readAt: null });

  res.status(200).json({ success: true, unreadCount, notification: updated });
});

/** POST /notifications/read-all — clears the badge in one call. */
export const markAllRead = asyncHandler(async (req, res) => {
  const now = new Date();
  const result = await Notification.updateMany(
    { userId: req.user._id, readAt: null },
    { $set: { readAt: now } }
  );

  res.status(200).json({
    success: true,
    message: "All notifications marked read",
    updated: result.modifiedCount ?? 0,
    unreadCount: 0,
  });
});
