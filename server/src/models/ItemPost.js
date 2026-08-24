import mongoose from "mongoose";

/** Item exchange categories. Mirrors Channel.itemKind — docs/STATES.md §3. */
export const ITEM_KIND = {
  LENDING: "LENDING",
  BORROWING: "BORROWING",
  LOST: "LOST",
  FOUND: "FOUND",
};

export const ITEM_STATUS = {
  OPEN: "OPEN",
  RESOLVED: "RESOLVED",
};

/**
 * A lending, borrowing, lost, or found post inside its channel.
 *
 * Structured rather than free chat because §6.2 measures resolved-versus-posted
 * per type, and that cannot be recovered from message text after the fact.
 */
const ItemPostSchema = new mongoose.Schema(
  {
    channelId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Channel",
      required: [true, "Channel is required"],
    },
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Author is required"],
    },
    kind: {
      type: String,
      enum: Object.values(ITEM_KIND),
      required: [true, "Item kind is required"],
    },
    title: {
      type: String,
      required: [true, "Title is required"],
      trim: true,
      maxlength: [120, "Title cannot exceed 120 characters"],
    },
    description: {
      type: String,
      default: "",
      trim: true,
      maxlength: [2000, "Description cannot exceed 2000 characters"],
    },
    status: {
      type: String,
      enum: Object.values(ITEM_STATUS),
      default: ITEM_STATUS.OPEN,
    },
    resolvedAt: { type: Date, default: null },
    /** Who resolved it — not always the author (§6.2 attribution). */
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Channel feed, newest first.
ItemPostSchema.index({ channelId: 1, createdAt: -1 });
// §6.2 resolution rate: the cohort is "posted in window", grouped by kind and
// status, so createdAt belongs in the index (docs/METRICS.md §3).
ItemPostSchema.index({ kind: 1, status: 1, createdAt: -1 });
// Status filter inside one channel's feed.
ItemPostSchema.index({ channelId: 1, status: 1, createdAt: -1 });
// "My posts".
ItemPostSchema.index({ authorId: 1, createdAt: -1 });

const ItemPost = mongoose.model("ItemPost", ItemPostSchema);
export default ItemPost;
