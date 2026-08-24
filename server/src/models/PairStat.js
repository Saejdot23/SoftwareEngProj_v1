import mongoose from "mongoose";

/**
 * Exactly one row per pair of users, keyed by canonical ordering
 * (`userLowId` < `userHighId` as hex strings) so A–B and B–A can never produce
 * two rows.
 *
 * Two jobs:
 *  - **Unique-learner bonus (§5.1).** The directional teach counts say whether
 *    this teacher has taught this learner before. The bonus fires only on a
 *    first, which is what stops one pair re-running sessions to inflate rank.
 *  - **Wash-trade detection (P2-08).** The symmetric `sessionCount` is what
 *    makes an A-teaches-B-teaches-A ring visible.
 */
const PairStatSchema = new mongoose.Schema(
  {
    userLowId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    userHighId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    /** Completed sessions between the pair, either direction. */
    sessionCount: { type: Number, default: 0, min: 0 },
    /** Times the low-id user taught the high-id user. */
    teachCountByLow: { type: Number, default: 0, min: 0 },
    /** Times the high-id user taught the low-id user. */
    teachCountByHigh: { type: Number, default: 0, min: 0 },

    firstSessionAt: { type: Date, default: null },
    lastSessionAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  }
);

// One row per pair — enforced by the database, not by convention.
PairStatSchema.index({ userLowId: 1, userHighId: 1 }, { unique: true });

/**
 * Order two ids canonically and report which slot the teacher landed in, so
 * callers increment the correct directional counter.
 */
PairStatSchema.statics.canonicalPair = function (teacherId, learnerId) {
  const teacher = String(teacherId);
  const learner = String(learnerId);
  const teacherIsLow = teacher < learner;

  return {
    userLowId: teacherIsLow ? teacherId : learnerId,
    userHighId: teacherIsLow ? learnerId : teacherId,
    teacherField: teacherIsLow ? "teachCountByLow" : "teachCountByHigh",
  };
};

const PairStat = mongoose.model("PairStat", PairStatSchema);
export default PairStat;
