/**
 * End-to-end smoke test for the core loop and the Phase 2 surfaces.
 *
 * Runs against a *running* server over HTTP, unlike the vitest suite which drives
 * the app in-process. That makes it the check to run against staging after a
 * deploy (P1-11) and the script to run before a demo.
 *
 *   node src/scripts/smoke.js [baseUrl]
 *
 * Exits non-zero on the first failed expectation.
 */

const BASE = (process.argv[2] || process.env.SMOKE_BASE_URL || "http://localhost:5000").replace(
  /\/$/,
  ""
);
const API = `${BASE}/api/v1`;

let passed = 0;

const check = (label, condition, detail) => {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${label}`);
    return;
  }
  console.error(`  FAIL ${label}`);
  if (detail !== undefined) console.error(`       got: ${JSON.stringify(detail)}`);
  process.exit(1);
};

const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
};

// Unique per run, so the script is re-runnable against a persistent database.
const stamp = process.hrtime.bigint().toString(36).slice(-8);

const register = async (label, extra = {}) => {
  const res = await call("POST", "/auth/register", {
    body: {
      name: `Smoke ${label} ${stamp}`,
      email: `smoke.${label}.${stamp}@university.edu`,
      password: "securepassword123",
      branch: "Computer Science",
      year: 3,
      ...extra,
    },
  });
  check(`register ${label}`, res.status === 201, res.body);
  return { token: res.body.accessToken, user: res.body.user };
};

const run = async () => {
  console.log(`\nUniVerse smoke test → ${BASE}\n`);

  // ---- Health -------------------------------------------------------------
  console.log("health");
  const health = await fetch(`${BASE}/health`).then((r) => r.json());
  check("health reports ok", health.status === "ok", health);
  check("database connected", health.db === "connected", health);

  // ---- Registration and profile ------------------------------------------
  console.log("\nregistration");
  const teacher = await register("teacher", { skillsOffered: ["python"] });
  const learner = await register("learner", { skillsWanted: ["python"] });

  const grant = teacher.user.pointsBalance;
  check("signup grant applied", grant > 0, grant);
  check("skills stored", teacher.user.skillsOffered.includes("python"), teacher.user);

  const config = await call("GET", "/config", { token: learner.token });
  const { learnCost, teachAward, uniqueLearnerBonus } = config.body.points;
  check("config exposes economy constants", learnCost > 0 && teachAward > 0, config.body);

  // ---- Profile edit -------------------------------------------------------
  console.log("\nprofile");
  const patched = await call("PATCH", "/users/me", {
    token: learner.token,
    body: { branch: "Electronics", skillsWanted: ["Python", " Guitar "] },
  });
  check("profile updated", patched.status === 200, patched.body);
  check(
    "tags normalised to lowercase",
    JSON.stringify(patched.body.user.skillsWanted) === JSON.stringify(["python", "guitar"]),
    patched.body.user.skillsWanted
  );

  // ---- Listing ------------------------------------------------------------
  console.log("\nlistings");
  const listing = await call("POST", "/listings", {
    token: teacher.token,
    body: {
      title: `Intro to Python ${stamp}`,
      description: "Loops, lists, and enough syntax to be dangerous.",
      tags: ["python", "programming"],
      mode: "EITHER",
    },
  });
  check("listing created", listing.status === 201, listing.body);
  const listingId = listing.body.listing._id;

  const browse = await call("GET", "/listings?limit=50", { token: learner.token });
  check(
    "listing visible in browse",
    browse.body.listings.some((l) => l._id === listingId),
    browse.status
  );

  const foreignEdit = await call("PATCH", `/listings/${listingId}`, {
    token: learner.token,
    body: { title: "Hijacked" },
  });
  check("cross-user edit refused", foreignEdit.status === 403, foreignEdit.body);

  // ---- Session request → accept → both confirm ---------------------------
  console.log("\nsession core loop");
  const requested = await call("POST", "/sessions", {
    token: learner.token,
    body: { listingId, message: "Free on Thursday?" },
  });
  check("session requested", requested.status === 201, requested.body);
  check("starts in REQUESTED", requested.body.session.status === "REQUESTED", requested.body.session.status);
  const sessionId = requested.body.session._id;

  const duplicate = await call("POST", "/sessions", {
    token: learner.token,
    body: { listingId },
  });
  check("duplicate open request refused", duplicate.status === 409, duplicate.body);

  const learnerAccept = await call("POST", `/sessions/${sessionId}/accept`, {
    token: learner.token,
  });
  check("learner cannot accept", learnerAccept.status === 403, learnerAccept.body);

  const accepted = await call("POST", `/sessions/${sessionId}/accept`, { token: teacher.token });
  check("teacher accepted", accepted.body.session?.status === "ACCEPTED", accepted.body);

  const firstConfirm = await call("POST", `/sessions/${sessionId}/confirm`, {
    token: teacher.token,
  });
  check("one-party confirm does NOT settle", firstConfirm.body.settled === false, firstConfirm.body);
  check(
    "still ACCEPTED after one confirm",
    firstConfirm.body.session.status === "ACCEPTED",
    firstConfirm.body.session.status
  );

  const repeatConfirm = await call("POST", `/sessions/${sessionId}/confirm`, {
    token: teacher.token,
  });
  check("repeat confirm by same party does NOT settle", repeatConfirm.body.settled === false, repeatConfirm.body);

  const settled = await call("POST", `/sessions/${sessionId}/confirm`, { token: learner.token });
  check("second party settles it", settled.body.settled === true, settled.body);
  check("status COMPLETED", settled.body.session.status === "COMPLETED", settled.body.session.status);
  check("completedAt stamped", Boolean(settled.body.session.completedAt), settled.body.session);

  // ---- Points moved -------------------------------------------------------
  console.log("\npoints");
  const teacherMe = await call("GET", "/users/me", { token: teacher.token });
  const learnerMe = await call("GET", "/users/me", { token: learner.token });

  const expectedTeacher = grant + teachAward + uniqueLearnerBonus;
  check(
    `teacher balance is ${expectedTeacher}`,
    teacherMe.body.user.pointsBalance === expectedTeacher,
    teacherMe.body.user.pointsBalance
  );
  check(
    `learner balance is ${grant - learnCost}`,
    learnerMe.body.user.pointsBalance === grant - learnCost,
    learnerMe.body.user.pointsBalance
  );
  check("teacher counted a unique mentee", teacherMe.body.user.uniqueMenteeCount === 1, teacherMe.body.user);
  check("learner sessionsTaken incremented", learnerMe.body.user.sessionsTaken === 1, learnerMe.body.user);

  // ---- Ledger -------------------------------------------------------------
  console.log("\nledger");
  const ledger = await call("GET", "/users/me/points?limit=50", { token: teacher.token });
  const types = ledger.body.transactions.map((t) => t.type);
  check("signup grant logged", types.includes("SIGNUP_GRANT"), types);
  check("teach award logged", types.includes("TEACH_AWARD"), types);
  check("unique bonus logged", types.includes("UNIQUE_LEARNER_BONUS"), types);
  check(
    "ledger sums to balance",
    ledger.body.transactions.reduce((sum, t) => sum + t.amount, 0) === expectedTeacher,
    ledger.body.transactions
  );

  const idempotent = await call("POST", `/sessions/${sessionId}/confirm`, { token: teacher.token });
  check("confirming a completed session is idempotent", idempotent.status === 200, idempotent.body);
  const afterRepeat = await call("GET", "/users/me", { token: teacher.token });
  check(
    "balance unchanged by repeat confirm",
    afterRepeat.body.user.pointsBalance === expectedTeacher,
    afterRepeat.body.user.pointsBalance
  );

  // ---- Channels and item posts -------------------------------------------
  console.log("\nchannels and item posts");
  const channels = await call("GET", "/channels", { token: teacher.token });
  const slugs = channels.body.channels.map((c) => c.slug).sort();
  check(
    "five canonical channels seeded",
    JSON.stringify(slugs) === JSON.stringify(["borrowing", "found", "general", "lending", "lost"]),
    slugs
  );

  const lending = channels.body.channels.find((c) => c.slug === "lending");
  const general = channels.body.channels.find((c) => c.slug === "general");

  const item = await call("POST", `/channels/${lending._id}/items`, {
    token: teacher.token,
    body: { title: `Lending a lab coat ${stamp}`, description: "Size M, free for a week." },
  });
  check("item post created", item.status === 201, item.body);
  check("kind taken from channel", item.body.item.kind === "LENDING", item.body.item);

  const wrongChannel = await call("POST", `/channels/${general._id}/items`, {
    token: teacher.token,
    body: { title: "Should not be allowed here" },
  });
  check("item post refused in discussion channel", wrongChannel.status === 400, wrongChannel.body);

  const strangerResolve = await call("PATCH", `/items/${item.body.item._id}/resolve`, {
    token: learner.token,
  });
  check("stranger cannot resolve", strangerResolve.status === 403, strangerResolve.body);

  const resolved = await call("PATCH", `/items/${item.body.item._id}/resolve`, {
    token: teacher.token,
  });
  check("author resolved it", resolved.body.item?.status === "RESOLVED", resolved.body);

  const twice = await call("PATCH", `/items/${item.body.item._id}/resolve`, {
    token: teacher.token,
  });
  check("resolution is one-way", twice.status === 400, twice.body);

  const feed = await call("GET", `/channels/${lending._id}/items?limit=50`, {
    token: teacher.token,
  });
  check("resolved count reported", feed.body.resolvedCount >= 1, feed.body.resolvedCount);

  // ---- Chat still works ---------------------------------------------------
  console.log("\nchat");
  const message = await call("POST", `/channels/${general._id}/messages`, {
    token: teacher.token,
    body: { content: `Smoke test message ${stamp}` },
  });
  check("message posted", message.status === 201, message.body);

  const history = await call("GET", `/channels/${general._id}/messages?limit=5`, {
    token: learner.token,
  });
  check("message readable", history.status === 200, history.status);

  // ---- Recommendations (P2-01) --------------------------------------------
  console.log("\nrecommendations");
  const recommended = await call("GET", "/listings/recommended?limit=50", {
    token: learner.token,
  });
  check("recommendations served", recommended.status === 200, recommended.body);
  check(
    "ranked by tag overlap",
    recommended.body.basis === "overlap",
    recommended.body.basis
  );
  const recommendedMine = recommended.body.listings.find((l) => l._id === listingId);
  check("the matching listing is recommended", Boolean(recommendedMine), recommended.body.listings.length);
  check("match score reported", recommendedMine?.matchScore >= 1, recommendedMine?.matchScore);

  const ownRecommendations = await call("GET", "/listings/recommended?limit=50", {
    token: teacher.token,
  });
  check(
    "own listings excluded from own recommendations",
    !(ownRecommendations.body.listings ?? []).some((l) => l._id === listingId),
    ownRecommendations.body.basis
  );

  // ---- Search (P2-06) -----------------------------------------------------
  console.log("\nsearch");
  const searched = await call(`GET`, `/listings?q=python&limit=50`, { token: learner.token });
  check("indexed search finds the listing", searched.body.listings.some((l) => l._id === listingId), searched.body.search);
  check("search strategy reported", ["text", "substring"].includes(searched.body.search), searched.body.search);

  const filtered = await call("GET", "/listings?mode=ONLINE&limit=50", { token: learner.token });
  check("mode filter accepted", filtered.status === 200, filtered.status);

  // ---- Leaderboard (P2-02) ------------------------------------------------
  console.log("\nleaderboard");
  const board = await call("GET", "/leaderboard?limit=50", { token: teacher.token });
  check("leaderboard served", board.status === 200, board.body);
  const teacherRow = (board.body.rows ?? []).find((r) => r.id === teacher.user.id);
  check("the teacher is ranked", Boolean(teacherRow), board.body.totalRanked);
  check("rank includes the bonus that earned it", teacherRow?.bonusPoints >= 1, teacherRow);
  check("unique mentees on the row", teacherRow?.uniqueMentees === 1, teacherRow);
  check("own standing returned", board.body.you?.id === teacher.user.id, board.body.you);
  check("snapshot freshness stated", Boolean(board.body.generatedAt), board.body);

  // ---- Clarity feedback (P2-05) -------------------------------------------
  console.log("\nclarity feedback");
  const teacherRates = await call("POST", `/sessions/${sessionId}/feedback`, {
    token: teacher.token,
    body: { clarity: 5 },
  });
  check("the teacher cannot rate their own session", teacherRates.status === 403, teacherRates.body);

  const rated = await call("POST", `/sessions/${sessionId}/feedback`, {
    token: learner.token,
    body: { clarity: 4, comment: `Smoke test rating ${stamp}` },
  });
  check("learner rated the session", rated.status === 201, rated.body);

  const ratedTwice = await call("POST", `/sessions/${sessionId}/feedback`, {
    token: learner.token,
    body: { clarity: 1 },
  });
  check("a rating cannot be resubmitted", ratedTwice.status === 409, ratedTwice.body);

  const mentor = await call("GET", `/users/${teacher.user.id}`, { token: learner.token });
  check("clarity score on the profile", mentor.body.user?.clarityScore === 4, mentor.body.user);

  // ---- Notifications (P2-07) ---------------------------------------------
  console.log("\nnotifications");
  const inbox = await call("GET", "/notifications?limit=50", { token: teacher.token });
  check("notifications served", inbox.status === 200, inbox.body);
  const notificationTypes = (inbox.body.notifications ?? []).map((n) => n.type);
  check("request notified the teacher", notificationTypes.includes("SESSION_REQUESTED"), notificationTypes);
  check("completion notified", notificationTypes.includes("SESSION_COMPLETED"), notificationTypes);
  check("rating notified", notificationTypes.includes("FEEDBACK_RECEIVED"), notificationTypes);

  const learnerInbox = await call("GET", "/notifications?limit=50", { token: learner.token });
  const learnerTypes = (learnerInbox.body.notifications ?? []).map((n) => n.type);
  check("acceptance notified the learner", learnerTypes.includes("SESSION_ACCEPTED"), learnerTypes);
  check(
    "confirm-needed nudge sent",
    learnerTypes.includes("CONFIRM_NEEDED"),
    learnerTypes
  );

  const readAll = await call("POST", "/notifications/read-all", { token: teacher.token });
  check("badge cleared", readAll.body.unreadCount === 0, readAll.body);

  // ---- Shareable summary (P2-03) -----------------------------------------
  console.log("\npublic profile");
  const handle = teacherMe.body.user.handle;
  check("a handle was assigned at registration", Boolean(handle), teacherMe.body.user);

  const publicRes = await fetch(`${API}/users/${handle}/summary`);
  const publicBody = await publicRes.json();
  check("summary readable without a token", publicRes.status === 200, publicBody);
  check("summary reports sessions taught", publicBody.summary?.sessionsTaught === 1, publicBody.summary);
  check("summary reports a rank", publicBody.summary?.rank >= 1, publicBody.summary);

  const leaked = JSON.stringify(publicBody);
  check("no email in the public summary", !leaked.includes("@university.edu"), "email present");
  check("no learning goals in the public summary", publicBody.summary?.skillsWanted === undefined, publicBody.summary);

  // ---- Anti-gaming guards (P2-08) ----------------------------------------
  console.log("\nanti-gaming guards");
  const guardsConfig = await call("GET", "/config", { token: learner.token });
  check("guards published", guardsConfig.body.guards?.pairSessionMaxPerWindow >= 1, guardsConfig.body.guards);

  const pairMax = guardsConfig.body.guards.pairSessionMaxPerWindow;
  let pairBlocked = null;
  // One session already exists for this pair; open requests up to the ceiling.
  for (let i = 1; i <= pairMax + 1; i += 1) {
    const attempt = await call("POST", "/sessions", {
      token: learner.token,
      body: { teacherId: teacher.user.id, skill: `guard probe ${i} ${stamp}` },
    });
    if (attempt.status === 429) {
      pairBlocked = attempt;
      break;
    }
  }
  check("per-pair rate limit refuses an excess request", pairBlocked?.status === 429, pairBlocked?.body);

  // ---- Admin surfaces are closed to students (P2-04, P2-08) -------------
  console.log("\nadmin surfaces");
  const metricsAsStudent = await call("GET", "/admin/metrics", { token: teacher.token });
  check("metrics refused to a student", metricsAsStudent.status === 403, metricsAsStudent.status);

  const auditAsStudent = await call("GET", "/admin/audit", { token: teacher.token });
  check("audit refused to a student", auditAsStudent.status === 403, auditAsStudent.status);

  const metricsAnonymous = await fetch(`${API}/admin/metrics`);
  check("metrics refused without a token", metricsAnonymous.status === 401, metricsAnonymous.status);

  console.log(`\n${passed} checks passed.\n`);
};

run().catch((error) => {
  console.error("\nSmoke test crashed:", error.message);
  process.exit(1);
});
