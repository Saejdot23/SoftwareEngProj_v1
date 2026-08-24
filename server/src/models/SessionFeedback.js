import mongoose from "mongoose";

export const CLARITY_MIN = 1;
export const CLARITY_MAX = 5;

/**
 * One learner's 1–5 rating of how clearly a completed session was taught.
 *
 * This is the §6.2 "clarity score" input, and the reason it is a structured row
 * rather than a chat message: a mean has to be computed from comparable numbers,
 * and free text cannot be averaged after the fact.
 *
 * Only the **learner** rates, and only the teacher is rated. Clarity of
 * explanation is a property of the teaching, so the party who received it is the
 * only one positioned to score it — see docs/METRICS.md §4.
 */
const SessionFeedbackSchema = new mongoose.Schema(
  {
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Session",
      required: [true, "Session is required"],
    },
    /** The rater — always the session's learner. */
    learnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Learner is required"],
    },
    /** The subject — always the session's teacher. */
    teacherId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Teacher is required"],
    },
    clarity: {
      type: Number,
      required: [true, "A clarity rating is required"],
      min: [CLARITY_MIN, `Clarity must be at least ${CLARITY_MIN}`],
      max: [CLARITY_MAX, `Clarity cannot be more than ${CLARITY_MAX}`],
      validate: {
        validator: Number.isInteger,
        message: "clarity must be a whole number from 1 to 5",
      },
    },
    comment: {
      type: String,
      default: "",
      trim: true,
      maxlength: [1000, "Comment cannot exceed 1000 characters"],
    },
  },
  {
    // Feedback is not editable, so an updatedAt would be a lie — and the
    // denormalised mean on User is only safe because of that.
    timestamps: { createdAt: true, updatedAt: false },
  }
);

/**
 * One rating per session, enforced by the database.
 *
 * This is what makes the §6.2 mean trustworthy: without it, a learner could move
 * a mentor's average by resubmitting, and the denormalised
 * `clarityScoreSum`/`clarityScoreCount` on User would drift from the rows.
 */
SessionFeedbackSchema.index({ sessionId: 1 }, { unique: true });
// A mentor's own feedback list, newest first.
SessionFeedbackSchema.index({ teacherId: 1, createdAt: -1 });
// docs/METRICS.md §4 averages over a window.
SessionFeedbackSchema.index({ createdAt: -1 });

// ---- Append-only enforcement ----
// Same reasoning as PointsTransaction: the mean is only defensible if a row
// cannot be quietly rewritten after it was counted.

const blockMutation = function (next) {
  next(new Error("SessionFeedback is append-only: a rating cannot be changed or withdrawn"));
};

SessionFeedbackSchema.pre("updateOne", blockMutation);
SessionFeedbackSchema.pre("updateMany", blockMutation);
SessionFeedbackSchema.pre("findOneAndUpdate", blockMutation);
SessionFeedbackSchema.pre("replaceOne", blockMutation);

SessionFeedbackSchema.pre("save", function (next) {
  if (!this.isNew) {
    return next(new Error("SessionFeedback is append-only: a rating cannot be changed"));
  }
  next();
});

const SessionFeedback = mongoose.model("SessionFeedback", SessionFeedbackSchema);
export default SessionFeedback;
