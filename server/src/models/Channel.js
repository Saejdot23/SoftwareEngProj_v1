import mongoose from "mongoose";
import { ITEM_KIND } from "./ItemPost.js";

const ChannelSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Channel name is required"],
      trim: true,
    },
    slug: {
      type: String,
      required: [true, "Channel slug is required"],
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      default: "",
    },
    type: {
      type: String,
      default: "PUBLIC",
    },
    /**
     * Item category this channel collects, or null for chat-only channels.
     * Held as data so §6.2 can group posts by type without parsing a channel
     * name — see docs/STATES.md §3.
     */
    itemKind: {
      type: String,
      enum: [...Object.values(ITEM_KIND), null],
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

const Channel = mongoose.model("Channel", ChannelSchema);
export default Channel;
