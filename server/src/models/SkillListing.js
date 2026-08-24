import mongoose from "mongoose";

/**
 * A skill someone offers to teach. Browsing these is the Skill Swap
 * marketplace (§4.1); `tags` is what P2-01 matches against skillsWanted.
 */
const SkillListingSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Owner is required"],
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
    /** Normalised lowercase tags — the recommendation join key. */
    tags: {
      type: [{ type: String, trim: true, lowercase: true }],
      default: [],
    },
    mode: {
      type: String,
      enum: ["ONLINE", "IN_PERSON", "EITHER"],
      default: "EITHER",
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

// Default browse: active listings, newest first.
SkillListingSchema.index({ isActive: 1, createdAt: -1 });
// Tag filter inside the active set, still returning newest first (P2-06). The
// leading isActive means the index serves the default browse too.
SkillListingSchema.index({ isActive: 1, tags: 1, createdAt: -1 });
// Mode filter (P2-06).
SkillListingSchema.index({ isActive: 1, mode: 1, createdAt: -1 });
// "My listings", including soft-deleted ones the owner may want to see.
SkillListingSchema.index({ ownerId: 1, isActive: 1, createdAt: -1 });

/**
 * Full-text search over the three fields a learner would search by (P2-06).
 *
 * Weighted so a title match outranks a passing mention in a description. This
 * replaces the Phase 1 `$regex` scan on `title` alone, which could not use an
 * index and could not see tags or descriptions at all.
 *
 * MongoDB allows exactly one text index per collection, which is why all three
 * fields share this one.
 */
SkillListingSchema.index(
  { title: "text", description: "text", tags: "text" },
  {
    name: "listing_search",
    weights: { title: 10, tags: 5, description: 1 },
  }
);

const SkillListing = mongoose.model("SkillListing", SkillListingSchema);
export default SkillListing;
