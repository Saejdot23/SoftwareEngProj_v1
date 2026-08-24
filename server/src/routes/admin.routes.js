import { Router } from "express";
import rateLimit from "express-rate-limit";
import { timingSafeEqual } from "crypto";
import User from "../models/User.js";
import { getMetrics, getAudit } from "../controllers/admin.controller.js";
import { authMiddleware, adminMiddleware } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { metricsSchema, auditSchema, promoteSchema } from "../validations/admin.validation.js";
import { assignHandle } from "../utils/handle.js";

const router = Router();

/**
 * DEV-ONLY: Bootstrap an admin user by email.
 *
 * Unauthenticated by necessity — it exists to create the first admin, who cannot
 * authenticate as one yet. Gated on `ADMIN_BOOTSTRAP_KEY`.
 *
 * **Hardened in P3-05.** It previously fell back to a key written in this file, so
 * anyone reading the repository could promote themselves on any deployment that had
 * not set the variable. There is now no default: an unset key disables the route
 * outright. The comparison is also length-safe and constant-time, and the route
 * carries its own strict rate limit, since a shared secret with unlimited guesses
 * is a shared secret with no protection.
 *
 * POST /api/v1/admin/promote
 * Body: { email, key }
 */
const bootstrapLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number.parseInt(process.env.ADMIN_BOOTSTRAP_MAX_ATTEMPTS, 10) || 5,
  message: {
    success: false,
    message: "Too many bootstrap attempts. Try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

/** Constant-time compare, so a wrong key leaks nothing through timing. */
const keyMatches = (supplied, expected) => {
  const a = Buffer.from(String(supplied ?? ""));
  const b = Buffer.from(String(expected ?? ""));
  // timingSafeEqual throws on a length mismatch, so compare lengths first — the
  // length of a secret is not the part worth protecting.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
};

router.post("/promote", bootstrapLimiter, validate(promoteSchema), async (req, res) => {
  const { email, key } = req.body;

  const validKey = process.env.ADMIN_BOOTSTRAP_KEY;

  // No key configured means the route is off, not that any key works.
  if (!validKey || validKey.trim() === "") {
    return res.status(403).json({
      success: false,
      message:
        "Admin bootstrap is disabled. Set ADMIN_BOOTSTRAP_KEY on the server to enable it.",
    });
  }

  if (!keyMatches(key, validKey)) {
    return res.status(403).json({ success: false, message: "Invalid bootstrap key" });
  }

  const user = await User.findOne({ email });
  if (!user) {
    return res.status(404).json({ success: false, message: "User not found" });
  }

  user.role = "ADMIN";
  await user.save();

  // Backfill a handle for accounts created before ADR-007, since an admin is the
  // most likely person to be looking at a profile page.
  if (!user.handle) {
    await assignHandle(user._id, user.name);
  }

  console.warn(`[admin] ${email} promoted to ADMIN via bootstrap key`);

  res.status(200).json({
    success: true,
    message: `User ${email} has been promoted to ADMIN`,
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  });
});

// Everything below is authenticated and ADMIN-only.
router.use(authMiddleware, adminMiddleware);

/** The §6 measurement surface (P2-04). Formulas in docs/METRICS.md. */
router.get("/metrics", validate(metricsSchema), getMetrics);

/** Points-gaming audit view (P2-08). */
router.get("/audit", validate(auditSchema), getAudit);

export default router;
