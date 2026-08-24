import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import rateLimit from "express-rate-limit";
import path from "path";
import { existsSync } from "fs";
import { fileURLToPath } from "url";
import router from "./routes/index.js";
import errorMiddleware from "./middleware/error.middleware.js";
import shareCardMiddleware from "./middleware/sharecard.middleware.js";
import ApiError from "./utils/ApiError.js";

const app = express();

/**
 * Security headers (P3-05).
 *
 * Phase 1 called bare `helmet()`. That was better than nothing but wrong in two
 * ways for how this app is actually deployed, and both only bite in the
 * single-image staging build where the API serves the SPA from its own origin:
 *
 *  1. **The default CSP would have broken chat.** `default-src 'self'` does not
 *     cover `ws:`/`wss:` — a WebSocket URL is a different scheme, and CSP matches
 *     on scheme — so Socket.IO's upgrade would have been blocked in production
 *     while working perfectly in development, where Vite serves the client from a
 *     different origin and none of these headers apply. `connect-src` is therefore
 *     explicit.
 *  2. **HSTS was on with a short default and no preload consideration**, which is
 *     the kind of header that is easy to set and hard to walk back. It is now
 *     stated deliberately.
 *
 * `style-src` allows inline because the bundled CSS is external but React inlines
 * a handful of computed styles; `img-src` allows `data:` for the avatar
 * placeholders and the share-card export.
 */
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'", "data:"],
        // Same-origin XHR plus the Socket.IO upgrade. Both schemes are listed
        // because the app is served over http locally and https in staging.
        connectSrc: ["'self'", "ws:", "wss:"],
        // No plugins, no framing, no form posts to third parties.
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'self'"],
        upgradeInsecureRequests: process.env.NODE_ENV === "production" ? [] : null,
      },
    },
    // Two years, subdomains included. Only sent over https, so it is inert
    // locally. Not preloaded: preload is effectively irreversible and is a
    // decision for whoever owns the institutional domain, not for this app.
    hsts: { maxAge: 63072000, includeSubDomains: true, preload: false },
    // Referrer is trimmed to the origin so a shared /p/:handle link does not leak
    // the full path of the page someone came from.
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    // The share-card export draws an SVG into a canvas from a blob URL; COEP
    // would require CORP headers on it for no security gain here.
    crossOriginEmbedderPolicy: false,
  })
);

// CORS configuration
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true,
  })
);

// Global request body limits
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// Rate limiting for auth endpoints to prevent brute force.
//
// NOTE for P3-05: this limit is per IP, and a campus network sits behind NAT —
// every student can share one public address. Set too low, this locks out the
// pilot it is meant to protect. The default is deliberately generous for that
// reason; the real fix is per-account throttling, which P3-05 owns.
const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: Number.parseInt(process.env.AUTH_RATE_LIMIT_MAX, 10) || 300,
  message: {
    success: false,
    message: "Too many authentication requests, please try again after 15 minutes",
  },
  standardHeaders: true,
  legacyHeaders: false,
  // A shared limiter across a whole suite is a false constraint: it makes tests
  // fail based on how many ran before them, not on what they assert. The limiter
  // itself is covered by a dedicated test that sets AUTH_RATE_LIMIT_MAX.
  skip: () => isTestEnv && !process.env.AUTH_RATE_LIMIT_MAX,
});

app.use("/api/v1/auth", authLimiter);

// Main API routes mapping
app.use("/api/v1", router);

/**
 * Liveness/readiness probe (P1-11).
 *
 * Unauthenticated and cheap, so a monitor can poll it. Returns 503 when the
 * database is unreachable — the §6.2 uptime metric measures whether login,
 * posting, and session requests actually work, and none of them do without Mongo,
 * so reporting 200 in that state would inflate the number.
 */
app.get("/health", (req, res) => {
  const stateNames = ["disconnected", "connected", "connecting", "disconnecting"];
  const readyState = mongoose.connection.readyState;
  const dbUp = readyState === 1;

  res.status(dbUp ? 200 : 503).json({
    success: dbUp,
    status: dbUp ? "ok" : "degraded",
    db: stateNames[readyState] ?? "unknown",
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// API greeting. Always available, so a smoke check has something to hit that is
// unambiguously the API rather than the client shell.
app.get("/api", (req, res) => {
  res.status(200).json({
    success: true,
    message: "UniVerse API v1",
  });
});

/**
 * Serve the built client, when there is one (P1-11).
 *
 * Staging ships as a single container: the API and the static bundle from one
 * process, so a deploy is one artifact rather than two that can drift apart. In
 * local development Vite serves the client instead and this block is skipped,
 * because `client/dist` is not built.
 *
 * Skipped under test on purpose. `client/dist` exists on a developer's machine
 * but not on a CI runner (the server job never builds the client), so leaving
 * this on would give the suite a different route table in the two places.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDist = process.env.CLIENT_DIST_PATH
  ? path.resolve(process.env.CLIENT_DIST_PATH)
  : path.resolve(__dirname, "../../client/dist");

/**
 * Open-graph tags for a shared profile (P2-03, ADR-007).
 *
 * A crawler does not run JavaScript, so `og:*` tags added by React never reach
 * one — a pasted link would preview as the bare app shell. This handler reads the
 * built `index.html`, substitutes real tags, and serves it; the SPA then hydrates
 * and renders the page normally for a human visitor.
 *
 * Registered before the static middleware and the SPA fallback so it wins for
 * `/p/:handle`, and only there. Passed `null` under test for the same reason the
 * static block below is skipped: `client/dist` exists on a developer's machine and
 * not on a CI runner, and a route whose response shape depends on that is a route
 * the suite cannot assert on.
 */
app.get("/p/:handle", shareCardMiddleware(isTestEnv ? null : clientDist));

if (!isTestEnv && existsSync(path.join(clientDist, "index.html"))) {
  app.use(express.static(clientDist));

  // SPA fallback. Registered after the API so it cannot shadow a route, and
  // scoped to GETs that aren't API calls so a bad /api path still 404s as JSON.
  app.get(/^(?!\/api\/|\/health$).*/, (req, res, next) => {
    if (req.method !== "GET") return next();
    res.sendFile(path.join(clientDist, "index.html"));
  });

  console.log(`Serving client build from ${clientDist}`);
} else {
  // No client build present — local dev, where Vite serves the app on :5173.
  app.get("/", (req, res) => {
    res.status(200).json({
      success: true,
      message: "UniVerse API is running. In development the client is served by Vite on port 5173.",
    });
  });
}

// Route not found fallback (404)
app.use((req, res, next) => {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
});

// Centralized error handling middleware
app.use(errorMiddleware);

export default app;
