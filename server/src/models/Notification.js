import mongoose from "mongoose";

/**
 * Notification kinds. Each one exists because a session stalls without it —
 * see the P2-07 note in docs/phases/PHASE-2.md.
 */
export const NOTIFICATION_TYPE = {
  /** A learner asked you to teach. Nothing happens until the teacher sees this. */
  SESSION_REQUESTED: "SESSION_REQUESTED",
  /** Your request was accepted. */
  SESSION_ACCEPTED: "SESSION_ACCEPTED",
  SESSION_DECLINED: "SESSION_DECLINED",
  SESSION_CANCELLED: "SESSION_CANCELLED",
  /**
   * The other party confirmed and is waiting on you. This is the one that
   * protects the §6.1 completion rate directly: a taught session that never
   * settles counts as a failure, and the only thing missing is a second click.
   */
  CONFIRM_NEEDED: "CONFIRM_NEEDED",
  /** Both confirmed; points settled. */
  SESSION_COMPLETED: "SESSION_COMPLETED",
  /** A learner rated your teaching (P2-05). */
  FEEDBACK_RECEIVED: "FEEDBACK_RECEIVED",
};

const NotificationSchema = new mongoose.Schema(
  {
    /** Recipient. Notifications are strictly per-user; there is no broadcast. */
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Recipient is required"],
    },
    type: {
      type: String,
      enum: Object.values(NOTIFICATION_TYPE),
      required: [true, "Notification type is required"],
    },
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Session",
      default: null,
    },
    /** Who caused it, for rendering "Priya accepted your request". */
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    /**
     * Rendered at write time, not at read time.
     *
     * A notification describes what happened *then*. Re-deriving the text on read
     * would make an old notification silently restate current state — "confirm
     * this session" long after it was cancelled.
     */
    title: {
      type: String,
      required: [true, "Title is required"],
      trim: true,
      maxlength: 160,
    },
    body: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },
    /** Where clicking it should land the user. */
    link: {
      type: String,
      default: "/sessions",
      trim: true,
      maxlength: 200,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// The bell: "my notifications, newest first" and the unread badge count.
NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ userId: 1, readAt: 1 });
// Used to suppress a duplicate nudge for the same session and type.
NotificationSchema.index({ userId: 1, sessionId: 1, type: 1 });

const Notification = mongoose.model("Notification", NotificationSchema);
export default Notification;
