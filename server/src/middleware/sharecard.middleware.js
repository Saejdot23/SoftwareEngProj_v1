import mongoose from "mongoose";
import path from "path";
import { readFile } from "fs/promises";
import User from "../models/User.js";
import { shareSummary } from "../utils/profile.js";
import { getRankFor } from "../services/leaderboard.service.js";

/**
 * Server-rendered open-graph tags for `/p/:handle` (P2-03, ADR-007).
 *
 * The problem this solves: LinkedIn, WhatsApp, and Slack fetch a URL and read the
 * `<head>` without running any JavaScript. A Vite SPA's `index.html` is static, so
 * tags set from React are invisible to all of them — a shared profile would
 * preview as the generic app shell, which defeats the point of a shareable card.
 *
 * So the tags are substituted into the built HTML here, before it is sent. The
 * page still boots normally afterwards and React renders the real profile for a
 * human.
 */

/** Escape for an HTML attribute value. Names and branches are user-supplied. */
const attr = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** One line of prose about the student, used as the preview description. */
const describe = (summary) => {
  const parts = [];

  if (summary.branch) parts.push(summary.branch);
  if (summary.sessionsTaught > 0) {
    parts.push(
      `taught ${summary.sessionsTaught} session${summary.sessionsTaught === 1 ? "" : "s"}`
    );
  }
  if (summary.uniqueMentees > 0) {
    parts.push(
      `mentored ${summary.uniqueMentees} student${summary.uniqueMentees === 1 ? "" : "s"}`
    );
  }
  if (summary.clarityScore) parts.push(`${summary.clarityScore}/5 clarity`);
  if (summary.skillsOffered.length) parts.push(`teaches ${summary.skillsOffered.slice(0, 4).join(", ")}`);

  return parts.length
    ? `${parts.join(" · ")} — on UniVerse.`
    : "Peer skill exchange on campus — UniVerse.";
};

const baseUrl = (req) => {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  return `${req.protocol}://${req.get("host")}`;
};

/** The tags a crawler needs, as an ordered list of ready-to-inject strings. */
export const buildOpenGraph = ({ title, description, url }) => [
  `<meta property="og:type" content="profile" />`,
  `<meta property="og:site_name" content="UniVerse" />`,
  `<meta property="og:title" content="${attr(title)}" />`,
  `<meta property="og:description" content="${attr(description)}" />`,
  `<meta property="og:url" content="${attr(url)}" />`,
  `<meta name="twitter:card" content="summary" />`,
  `<meta name="twitter:title" content="${attr(title)}" />`,
  `<meta name="twitter:description" content="${attr(description)}" />`,
  `<meta name="description" content="${attr(description)}" />`,
];

/**
 * Build the middleware.
 *
 * `clientDist` may be `null`, which means "there is no build to inject into" —
 * local development, and under test. In that case the route answers with the
 * summary and the tags it *would* have injected, so the endpoint stays
 * exercisable and its behaviour does not depend on whether someone happens to
 * have run `vite build` on this machine.
 */
export const shareCardMiddleware = (clientDist) => async (req, res, next) => {
  const { handle } = req.params;

  try {
    const asId = mongoose.isValidObjectId(handle) ? { _id: handle } : null;

    const user =
      (asId && (await User.findOne(asId).lean())) ||
      (await User.findOne({ handle: String(handle).toLowerCase() }).lean());

    if (!user) {
      // Let the SPA fallback render its own not-found state rather than 404ing
      // the whole page — a stale link should still land somewhere usable.
      return next();
    }

    const { rank, rankOf } = await getRankFor(user._id);
    const summary = shareSummary(user, { rank, rankOf });

    const title = `${summary.name} on UniVerse`;
    const description = describe(summary);
    const url = `${baseUrl(req)}/p/${summary.handle ?? summary.id}`;
    const openGraph = { title, description, url };

    let html = null;
    if (clientDist) {
      try {
        html = await readFile(path.join(clientDist, "index.html"), "utf8");
      } catch {
        html = null;
      }
    }

    if (!html) {
      return res.status(200).json({
        success: true,
        note: "No client build to inject into. In development the page is served by Vite on port 5173; `openGraph` is what a crawler would receive in staging.",
        summary,
        openGraph,
        tags: buildOpenGraph(openGraph),
      });
    }

    // Replace the shell's own <title> so the tab and the preview agree, then
    // append the tags just before </head>.
    const tags = buildOpenGraph(openGraph).join("\n    ");
    const withTitle = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${attr(title)}</title>`);
    const withTags = withTitle.includes("</head>")
      ? withTitle.replace("</head>", `    ${tags}\n  </head>`)
      : withTitle;

    res.set("Content-Type", "text/html; charset=utf-8");
    // Short public cache: crawlers refetch, and a profile's counters move.
    res.set("Cache-Control", "public, max-age=300");
    return res.status(200).send(withTags);
  } catch (error) {
    // A share preview is not worth failing a page load over.
    console.error("Share card render failed:", error.message);
    return next();
  }
};

export default shareCardMiddleware;
