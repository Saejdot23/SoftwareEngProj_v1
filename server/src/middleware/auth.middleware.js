import jwt from "jsonwebtoken";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import User from "../models/User.js";

export const authMiddleware = asyncHandler(async (req, res, next) => {
  const authHeader = req.header("Authorization") || req.header("authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new ApiError(401, "Authorization token is missing or invalid");
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    const user = await User.findById(decoded.id).select("-password -refreshToken");

    if (!user) {
      throw new ApiError(401, "User session not found or user deleted");
    }

    req.user = user;
    next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      throw new ApiError(401, "Access token has expired");
    }
    throw new ApiError(401, "Invalid access token");
  }
});

/**
 * Restrict a route to `ADMIN`. Must be mounted **after** `authMiddleware`.
 *
 * The metrics surface (P2-04) and the transaction audit view (P2-08) both read
 * across every user's activity, so neither is a student-facing read.
 */
export const adminMiddleware = asyncHandler(async (req, res, next) => {
  if (!req.user) {
    throw new ApiError(401, "Authentication required");
  }
  if (req.user.role !== "ADMIN") {
    throw new ApiError(403, "This endpoint is restricted to administrators");
  }
  next();
});
