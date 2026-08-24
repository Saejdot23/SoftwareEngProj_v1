import mongoose from "mongoose";

const MessageSchema = new mongoose.Schema(
  {
    channelId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Channel",
      required: [true, "Channel ID is required"],
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Sender ID is required"],
    },
    content: {
      type: String,
      required: [true, "Message content is required"],
      trim: true,
      maxlength: [2000, "Message cannot exceed 2000 characters"],
    },
    attachments: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

/**
 * Cursor pagination index (P3-01).
 *
 * `{ channelId, _id: { $lt: cursor } }` sorted by `_id` descending is served
 * entirely from this index — no in-memory sort, no documents walked and discarded,
 * and the same cost for page 50 as for page 1.
 *
 * This **replaces** `{ channelId: 1, createdAt: 1 }`, which nothing queries any
 * more now that `_id` is both the sort key and the cursor. Note for a live
 * database: removing the line does not drop an index that already exists, so the
 * old one needs `db.messages.dropIndex("channelId_1_createdAt_1")` by hand — see
 * docs/SCALE.md.
 */
MessageSchema.index({ channelId: 1, _id: -1 });

const Message = mongoose.model("Message", MessageSchema);
export default Message;
