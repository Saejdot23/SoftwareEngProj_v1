import mongoose from "mongoose";

/** See docs/STATES.md §1 for the full transition table. */
export const SESSION_STATUS = {
  REQUESTED: "REQUESTED",
  ACCEPTED: "ACCEPTED",
  COMPLETED: "COMPLETED",
  DECLINED: "DECLINED",
  CANCELLED: "CANCELLED",
  EXPIRED: "EXPIRED",
};

export const TERMINAL_STATUSES = [
  SESSION_STATUS.COMPLETED,
  SESSION_STATUS.DECLINED,
  SESSION_STATUS.CANCELLED,
  SESSION_STATUS.EXPIRED,
];

/** Days a request stays live before it can be swept to EXPIRED. */
export const SESSION_TTL_DAYS = 30;

const SessionSchema = new mongoose.Schema(
  {
    /** Listing the request came from. Null if requested directly off a profile. */
    listingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SkillListing",
      default: null,
    },
    teacherId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Teacher is required"],
    },
    learnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Learner is required"],
    },
    /** Denormalised at request time so the record survives listing edits. */
    skill: {
      type: String,
      required: [true, "Skill is required"],
      trim: true,
      maxlength: [120, "Skill cannot exceed 120 characters"],
    },
    message: {
      type: String,
      default: "",
      trim: true,
      maxlength: [1000, "Message cannot exceed 1000 characters"],
    },

    status: {
      type: String,
      enum: Object.values(SESSION_STATUS),
      default: SESSION_STATUS.REQUESTED,
    },

    // ---- Both-party confirmation (§5.1, §10) ----
    teacherConfirmed: { type: Boolean, default: false },
    learnerConfirmed: { type: Boolean, default: false },

    // ---- Timestamps: every transition stamps its own field (§6 attribution) ----
    requestedAt: { type: Date, default: Date.now },
    acceptedAt: { type: Date, default: null },
    declinedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    teacherConfirmedAt: { type: Date, default: null },
    learnerConfirmedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },

    /**
     * Idempotency marker. The conditional update that sets this is what makes a
     * concurrent double-confirm settle exactly once — see docs/STATES.md §1.
     */
    settledAt: { type: Date, default: null },

    /** Audit copy of what the teacher actually earned, bonus included. */
    pointsAwarded: { type: Number, default: 0 },
    /** Audit copy of what the learner was actually debited. */
    pointsDeducted: { type: Number, default: 0 },
    /** Whether the unique-learner bonus fired on this session. */
    bonusApplied: { type: Boolean, default: false },
    /**
     * Which session this was between these two, in this direction (1 = first).
     *
     * Recorded at settlement so the ADR-006 decay is auditable: it explains why
     * `pointsAwarded` was below `TEACH_AWARD` without needing to re-derive the
     * pair's history after the fact.
     */
    pairSessionIndex: { type: Number, default: 0 },
  },
  {
    timestamps: true,
  }
);

// Session inbox: "requests to me" / "requests I made", newest first.
SessionSchema.index({ teacherId: 1, status: 1, requestedAt: -1 });
SessionSchema.index({ learnerId: 1, status: 1, requestedAt: -1 });
// §6.1 completion rate is a window query over requestedAt grouped by status.
SessionSchema.index({ status: 1, requestedAt: -1 });
// §6.2 unique mentee reach groups completed sessions by teacher (P2-04).
SessionSchema.index({ status: 1, completedAt: -1, teacherId: 1 });
// The ADR-006 per-pair rate limit counts a pair's recent sessions in both
// directions, so both orderings need to be servable.
SessionSchema.index({ teacherId: 1, learnerId: 1, requestedAt: -1 });
SessionSchema.index({ learnerId: 1, teacherId: 1, requestedAt: -1 });
// Expiry sweep.
SessionSchema.index({ expiresAt: 1, status: 1 });

const Session = mongoose.model("Session", SessionSchema);
export default Session;
