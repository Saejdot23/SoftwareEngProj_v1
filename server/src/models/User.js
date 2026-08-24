import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

/** Credits are whole numbers — no rounding drift in a points economy. */
const integerOnly = {
  validator: Number.isInteger,
  message: "{PATH} must be a whole number",
};

/** Skill tags are matched by equality (P2-01), so normalise on the way in. */
const skillTag = {
  type: String,
  trim: true,
  lowercase: true,
};

const UserSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, "Please provide a valid email address"],
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: [6, "Password must be at least 6 characters"],
    },
    avatar: {
      type: String,
      default: "",
    },
    /**
     * Public share address for `/p/:handle` (ADR-007). Auto-assigned at
     * registration so every account has one, editable once by the owner.
     *
     * `sparse` matters: pre-Phase-2 rows have no handle, and a plain unique index
     * would treat all of their missing values as one duplicate `null`.
     */
    handle: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      match: [
        /^[a-z0-9][a-z0-9-]{2,29}$/,
        "A handle is 3–30 characters: letters, numbers and hyphens, starting with a letter or number",
      ],
    },
    university: {
      type: String,
      default: "",
    },
    /** Proposal §4.1/§9.1 name this "branch". See ADR-004. */
    branch: {
      type: String,
      default: "",
      trim: true,
    },
    /**
     * @deprecated Superseded by `branch` (ADR-004). Retained so pre-Phase-1
     * documents still read back; nothing writes it any more.
     */
    department: {
      type: String,
      default: "",
    },
    year: {
      type: Number,
      min: [1, "Year must be at least 1"],
      max: [5, "Year cannot be more than 5"],
    },
    role: {
      type: String,
      enum: ["USER", "ADMIN"],
      default: "USER",
    },

    // ---- Skill Swap profile (§4.1) ----

    /** Skills this user can teach. Feeds other users' recommendations. */
    skillsOffered: {
      type: [skillTag],
      default: [],
    },
    /** Skills this user wants to learn. Drives their own recommendations. */
    skillsWanted: {
      type: [skillTag],
      default: [],
    },

    // ---- Points and reputation (§4.1, §5.1) ----

    pointsBalance: {
      type: Number,
      default: 0,
      min: [0, "Points balance cannot be negative"],
      validate: integerOnly,
    },
    sessionsTaught: {
      type: Number,
      default: 0,
      min: 0,
      validate: integerOnly,
    },
    sessionsTaken: {
      type: Number,
      default: 0,
      min: 0,
      validate: integerOnly,
    },
    /** Distinct learners reached — the §6.2 "unique mentee reach" numerator. */
    uniqueMenteeCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: integerOnly,
    },
    /** Lifetime bonus total, checked against UNIQUE_BONUS_CAP (§10). */
    bonusPointsEarned: {
      type: Number,
      default: 0,
      min: 0,
      validate: integerOnly,
    },

    // ---- Clarity feedback (§6.2, P2-05) ----
    //
    // Denormalised sum and count rather than an aggregation per read, so the
    // leaderboard and every profile card can show a mean cheaply. Safe to
    // denormalise because feedback rows are append-only and capped at one per
    // session — there is no edit path for these to drift away from.

    clarityScoreSum: {
      type: Number,
      default: 0,
      min: 0,
      validate: integerOnly,
    },
    clarityScoreCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: integerOnly,
    },

    refreshToken: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Tag-overlap recommendations (P2-01) read both arrays.
UserSchema.index({ skillsOffered: 1 });
UserSchema.index({ skillsWanted: 1 });
// Leaderboard ordering (P2-02). Compound, in the exact sort order the snapshot
// aggregation uses, so the eligible board is read straight off the index.
UserSchema.index({ pointsBalance: -1, uniqueMenteeCount: -1, sessionsTaught: -1, createdAt: 1 });
// §6.2 "unique mentee reach across branches" groups on branch (ADR-004).
UserSchema.index({ branch: 1 });

/**
 * Mean clarity rating, or null when nobody has rated this mentor yet.
 *
 * `null` rather than 0: an unrated mentor is unmeasured, and showing them a 0
 * would read as the worst possible score (§6.2 clarity is on a 1–5 scale, so 0
 * is not even in range).
 */
UserSchema.methods.clarityScore = function () {
  if (!this.clarityScoreCount) return null;
  return this.clarityScoreSum / this.clarityScoreCount;
};

// Encrypt password before saving
UserSchema.pre("save", async function (next) {
  if (!this.isModified("password")) {
    return next();
  }
  try {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Compare password
UserSchema.methods.comparePassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

// Generate Access Token
UserSchema.methods.generateAccessToken = function () {
  return jwt.sign(
    { id: this._id, email: this.email, role: this.role },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: "15m" }
  );
};

// Generate Refresh Token
UserSchema.methods.generateRefreshToken = function () {
  return jwt.sign(
    { id: this._id },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: "7d" }
  );
};

const User = mongoose.model("User", UserSchema);
export default User;
