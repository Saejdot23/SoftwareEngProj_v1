import User from "../models/User.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { selfProfile } from "../utils/profile.js";
import { grantSignupPoints } from "../services/points.service.js";
import { assignHandle } from "../utils/handle.js";
import { checkSignupEmail } from "../utils/email.js";
import {
  recordLoginFailure,
  clearLoginFailures,
} from "../middleware/loginThrottle.middleware.js";

// Register User
export const register = asyncHandler(async (req, res) => {
  const { name, email, password, university, branch, department, year, skillsOffered, skillsWanted } =
    req.body;

  // §4.3 trust layer (P3-05). Exact-or-subdomain match, and plus-aliases refused —
  // see the two defects documented in utils/email.js. Inert only when
  // UNIVERSITY_EMAIL_DOMAIN is unset, which staging and production must not leave
  // blank (docs/DEPLOY.md).
  const emailCheck = checkSignupEmail(email);
  if (!emailCheck.ok) {
    throw new ApiError(400, emailCheck.reason);
  }

  // Check if user already exists
  const existingUser = await User.findOne({ email });
  if (existingUser) {
    throw new ApiError(400, "Email is already registered");
  }

  const user = new User({
    name,
    email,
    password,
    university,
    // `department` is accepted as a legacy alias for `branch` — see ADR-004.
    branch: branch ?? department ?? "",
    year,
    skillsOffered,
    skillsWanted,
    role: "USER",
  });

  const accessToken = user.generateAccessToken();
  const refreshToken = user.generateRefreshToken();

  user.refreshToken = refreshToken;
  await user.save();

  // Seed liquidity, so the learner half of the loop is reachable immediately
  // (ADR-003). Written through the ledger like any other movement.
  await grantSignupPoints(user._id);

  // Public share handle (ADR-007). Assigned now rather than on demand, so the
  // P2-03 share link works for an account whose owner never opens their profile.
  // Best-effort: a handle is a convenience, and the id resolves a summary URL
  // either way, so a collision storm must not fail a registration.
  await assignHandle(user._id, user.name);

  // Re-read so the response carries the granted balance.
  const created = await User.findById(user._id);

  res.status(201).json({
    success: true,
    message: "Registration successful",
    user: selfProfile(created),
    accessToken,
    refreshToken,
  });
});

// Login User
export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email });
  if (!user) {
    // Counted even for an unknown address, so probing for valid emails costs an
    // attacker the same budget as guessing a password (P3-05).
    recordLoginFailure(email);
    throw new ApiError(401, "Invalid email or password");
  }

  const isPasswordValid = await user.comparePassword(password);
  if (!isPasswordValid) {
    recordLoginFailure(email);
    throw new ApiError(401, "Invalid email or password");
  }

  // Success clears the counter, so a student who mistypes twice and then gets it
  // right is not one attempt away from a lockout.
  clearLoginFailures(email);

  const accessToken = user.generateAccessToken();
  const refreshToken = user.generateRefreshToken();

  user.refreshToken = refreshToken;
  await user.save();

  res.status(200).json({
    success: true,
    message: "Login successful",
    user: selfProfile(user),
    accessToken,
    refreshToken,
  });
});

// Refresh Tokens
export const refresh = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    throw new ApiError(400, "Refresh token is required");
  }

  const user = await User.findOne({ refreshToken });
  if (!user) {
    throw new ApiError(401, "Invalid or expired refresh token");
  }

  const accessToken = user.generateAccessToken();
  const newRefreshToken = user.generateRefreshToken();

  user.refreshToken = newRefreshToken;
  await user.save();

  res.status(200).json({
    success: true,
    accessToken,
    refreshToken: newRefreshToken,
  });
});

// Logout User
export const logout = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;

  if (refreshToken) {
    const user = await User.findOne({ refreshToken });
    if (user) {
      user.refreshToken = null;
      await user.save();
    }
  }

  res.status(200).json({
    success: true,
    message: "Logged out successfully",
  });
});

// Get Current User Profile
export const getMe = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw new ApiError(404, "User not found");
  }

  res.status(200).json({
    success: true,
    user: selfProfile(req.user),
  });
});
