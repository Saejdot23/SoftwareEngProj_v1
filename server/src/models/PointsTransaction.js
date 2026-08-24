import mongoose from "mongoose";

export const TRANSACTION_TYPE = {
  SIGNUP_GRANT: "SIGNUP_GRANT",
  TEACH_AWARD: "TEACH_AWARD",
  LEARN_COST: "LEARN_COST",
  UNIQUE_LEARNER_BONUS: "UNIQUE_LEARNER_BONUS",
};

/**
 * Immutable, append-only points ledger.
 *
 * §5.1: "All point transactions are logged per session for auditability and
 * dispute resolution." Every movement of every credit lands here, including the
 * signup grant, so a balance can always be reconciled by summing a user's rows.
 */
const PointsTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "User is required"],
    },
    /** Null only for SIGNUP_GRANT, which has no originating session. */
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Session",
      default: null,
    },
    type: {
      type: String,
      enum: Object.values(TRANSACTION_TYPE),
      required: [true, "Transaction type is required"],
    },
    /** Signed: credits positive, debits negative. Always a whole number. */
    amount: {
      type: Number,
      required: [true, "Amount is required"],
      validate: {
        validator: Number.isInteger,
        message: "amount must be a whole number",
      },
    },
    /** The account balance immediately after this row was applied. */
    balanceAfter: {
      type: Number,
      required: [true, "balanceAfter is required"],
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: "balanceAfter must be a whole number",
      },
    },
    note: {
      type: String,
      default: "",
      trim: true,
      maxlength: 300,
    },
  },
  {
    // Rows are never modified, so an updatedAt would be a lie.
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// Wallet history, and the reconciliation sum.
PointsTransactionSchema.index({ userId: 1, createdAt: -1 });
// "Show me everything this session paid" — dispute resolution.
PointsTransactionSchema.index({ sessionId: 1 });

// ---- Append-only enforcement ----
// Mongo has no immutability primitive, so the guard lives at the model layer:
// the ledger is the audit trail, and a silently editable audit trail is worthless.

const blockMutation = function (next) {
  next(new Error("PointsTransaction is append-only: rows cannot be modified or deleted"));
};

PointsTransactionSchema.pre("updateOne", blockMutation);
PointsTransactionSchema.pre("updateMany", blockMutation);
PointsTransactionSchema.pre("findOneAndUpdate", blockMutation);
PointsTransactionSchema.pre("replaceOne", blockMutation);
PointsTransactionSchema.pre("deleteOne", blockMutation);
PointsTransactionSchema.pre("deleteMany", blockMutation);
PointsTransactionSchema.pre("findOneAndDelete", blockMutation);
PointsTransactionSchema.pre("findOneAndReplace", blockMutation);

// Re-saving an already-persisted document is an edit too.
PointsTransactionSchema.pre("save", function (next) {
  if (!this.isNew) {
    return next(new Error("PointsTransaction is append-only: rows cannot be modified"));
  }
  next();
});

const PointsTransaction = mongoose.model("PointsTransaction", PointsTransactionSchema);
export default PointsTransaction;
