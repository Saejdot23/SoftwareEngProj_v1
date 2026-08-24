/**
 * Demo data for local development and demos.
 *
 * Creates a small cohort of students with skills, listings, item posts, and
 * sessions in *every* state, so each page has something real on it. An empty
 * marketplace demos badly and hides most of the UI.
 *
 *   node src/scripts/demo-seed.js [baseUrl]
 *
 * Re-runnable: existing accounts are logged into rather than recreated.
 * Development only — never point this at production.
 */

const BASE = (process.argv[2] || process.env.SMOKE_BASE_URL || "http://localhost:5000").replace(
  /\/$/,
  ""
);
const API = `${BASE}/api/v1`;
const PASSWORD = "demopassword123";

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

const STUDENTS = [
  {
    key: "priya",
    name: "Priya Sharma",
    branch: "Computer Science",
    year: 4,
    offers: ["python", "data structures", "interview prep"],
    wants: ["public speaking", "guitar"],
    listings: [
      {
        title: "Python for absolute beginners",
        description:
          "Variables through functions in about 90 minutes. Bring a laptop with Python installed; if you can't install it we'll use an online editor.",
        tags: ["python", "programming", "beginner"],
        mode: "IN_PERSON",
      },
      {
        title: "Cracking the DSA interview round",
        description:
          "Arrays, hashing, two pointers, and how to talk through a solution out loud. I've done this round at three companies.",
        tags: ["data structures", "interview prep", "algorithms"],
        mode: "EITHER",
      },
    ],
  },
  {
    key: "arjun",
    name: "Arjun Mehta",
    branch: "Electronics & Communication",
    year: 3,
    offers: ["circuit design", "arduino", "soldering"],
    wants: ["python", "machine learning"],
    listings: [
      {
        title: "Soldering without burning yourself",
        description:
          "Through-hole basics, tinning, desoldering a mistake. I have a spare iron, just turn up.",
        tags: ["soldering", "electronics", "hardware"],
        mode: "IN_PERSON",
      },
    ],
  },
  {
    key: "neha",
    name: "Neha Kapoor",
    branch: "Mechanical Engineering",
    year: 2,
    offers: ["solidworks", "public speaking"],
    wants: ["python", "interview prep"],
    listings: [
      {
        title: "Speaking to a room without freezing",
        description:
          "Structure, breathing, and what to do with your hands. We'll record a two-minute talk and watch it back — that part is uncomfortable but it works.",
        tags: ["public speaking", "communication", "soft skills"],
        mode: "IN_PERSON",
      },
    ],
  },
  {
    key: "rahul",
    name: "Rahul Verma",
    branch: "Computer Science",
    year: 4,
    offers: ["machine learning", "python", "linear algebra"],
    wants: ["solidworks", "circuit design"],
    listings: [
      {
        title: "Your first neural network, no maths degree needed",
        description:
          "What a gradient actually is, then train a small classifier end to end in PyTorch.",
        tags: ["machine learning", "python", "pytorch"],
        mode: "ONLINE",
      },
    ],
  },
  {
    key: "sana",
    name: "Sana Iqbal",
    branch: "Chemical Engineering",
    year: 3,
    offers: ["guitar", "music theory"],
    wants: ["data structures", "machine learning"],
    listings: [
      {
        title: "Guitar: four chords and a campfire song",
        description:
          "Absolute beginners welcome. I have two guitars so you don't need to own one yet.",
        tags: ["guitar", "music", "beginner"],
        mode: "IN_PERSON",
      },
    ],
  },
];

const ITEM_POSTS = {
  lending: [
    { title: "Lending a TI-84 calculator", description: "Free for the exam week, just return it after." },
    { title: "Spare lab coat, size M", description: "Clean, barely used. Happy to lend for a semester." },
  ],
  borrowing: [
    { title: "Need a tripod for Saturday", description: "Shooting a short film for a club project. One day only." },
    { title: "Looking to borrow Vol. 2 of Griffiths", description: "Just for the weekend before the quiz." },
  ],
  lost: [
    { title: "Lost my ID card near H block", description: "Dropped it somewhere between the mess and H block on Tuesday evening." },
    { title: "Lost a blue water bottle in the library", description: "Second floor, near the window seats. Has a dent on the base." },
  ],
  found: [
    { title: "Found a set of keys outside the gym", description: "Three keys on a red carabiner. Message me and describe it." },
  ],
};

const log = (message) => console.log(message);

/** Register, or log in if the account already exists. */
const ensureStudent = async (student) => {
  const email = `${student.key}@university.edu`;

  const registered = await call("POST", "/auth/register", {
    body: {
      name: student.name,
      email,
      password: PASSWORD,
      branch: student.branch,
      year: student.year,
      university: "Thapar Institute of Engineering and Technology",
      skillsOffered: student.offers,
      skillsWanted: student.wants,
    },
  });

  if (registered.status === 201) {
    log(`  created ${email}`);
    return { ...student, email, token: registered.body.accessToken, id: registered.body.user.id };
  }

  const loggedIn = await call("POST", "/auth/login", { body: { email, password: PASSWORD } });
  if (loggedIn.status !== 200) {
    throw new Error(`could not create or log in ${email}: ${JSON.stringify(loggedIn.body)}`);
  }
  log(`  reusing ${email}`);
  return { ...student, email, token: loggedIn.body.accessToken, id: loggedIn.body.user.id };
};

const run = async () => {
  log(`\nSeeding demo data → ${BASE}\n`);

  const health = await fetch(`${BASE}/health`).then((r) => r.json());
  if (health.status !== "ok") throw new Error("server is not healthy — is it running?");

  // ---- Students ------------------------------------------------------------
  log("students");
  const people = {};
  for (const student of STUDENTS) {
    people[student.key] = await ensureStudent(student);
  }

  // ---- Listings ------------------------------------------------------------
  log("\nlistings");
  for (const student of STUDENTS) {
    const person = people[student.key];
    const existing = await call("GET", "/listings?mine=true&limit=50", { token: person.token });
    const titles = new Set((existing.body.listings ?? []).map((l) => l.title));

    for (const listing of student.listings) {
      if (titles.has(listing.title)) {
        log(`  exists  "${listing.title}"`);
        continue;
      }
      const created = await call("POST", "/listings", { token: person.token, body: listing });
      log(
        created.status === 201
          ? `  created "${listing.title}" (${person.name})`
          : `  FAILED  "${listing.title}": ${JSON.stringify(created.body)}`
      );
    }
  }

  // ---- Item posts ----------------------------------------------------------
  log("\nitem posts");
  const channels = await call("GET", "/channels", { token: people.priya.token });
  const bySlug = Object.fromEntries(channels.body.channels.map((c) => [c.slug, c]));
  const authors = [people.priya, people.arjun, people.neha, people.sana];
  let authorIndex = 0;
  const createdItems = [];

  for (const [slug, posts] of Object.entries(ITEM_POSTS)) {
    const channel = bySlug[slug];
    if (!channel) continue;

    const existing = await call("GET", `/channels/${channel._id}/items?limit=50`, {
      token: people.priya.token,
    });
    const titles = new Set((existing.body.items ?? []).map((i) => i.title));

    for (const post of posts) {
      if (titles.has(post.title)) {
        log(`  exists  [${slug}] "${post.title}"`);
        continue;
      }
      const author = authors[authorIndex++ % authors.length];
      const created = await call("POST", `/channels/${channel._id}/items`, {
        token: author.token,
        body: post,
      });
      if (created.status === 201) {
        createdItems.push({ item: created.body.item, author });
        log(`  created [${slug}] "${post.title}"`);
      } else {
        log(`  FAILED  [${slug}] "${post.title}": ${JSON.stringify(created.body)}`);
      }
    }
  }

  // Resolve one, so the channel shows a non-zero resolution rate (§6.2).
  const toResolve = createdItems.find((entry) => entry.item.kind === "LENDING");
  if (toResolve) {
    const resolved = await call("PATCH", `/items/${toResolve.item._id}/resolve`, {
      token: toResolve.author.token,
    });
    if (resolved.status === 200) log(`  resolved "${toResolve.item.title}"`);
  }

  // ---- Chat ----------------------------------------------------------------
  log("\nchat");
  const general = bySlug.general;
  const chatter = [
    [people.priya, "Anyone else in the DSA elective this term?"],
    [people.arjun, "Yeah, I'm in the Tuesday slot. The first assignment is rough."],
    [people.neha, "If anyone wants to practise presentations before the review, I'm running a session — it's on Skill Swap."],
    [people.rahul, "Signed up for the guitar one. Never held one before, this should be funny."],
  ];
  const history = await call("GET", `/channels/${general._id}/messages?limit=50`, {
    token: people.priya.token,
  });
  const seen = new Set((history.body.messages ?? []).map((m) => m.content));
  for (const [person, content] of chatter) {
    if (seen.has(content)) continue;
    await call("POST", `/channels/${general._id}/messages`, { token: person.token, body: { content } });
    log(`  ${person.name}: ${content.slice(0, 48)}…`);
  }

  // ---- Sessions in every state --------------------------------------------
  log("\nsessions");

  const listingOf = async (person, title) => {
    const res = await call("GET", "/listings?mine=true&limit=50", { token: person.token });
    return (res.body.listings ?? []).find((l) => l.title === title);
  };

  const openSessions = await call("GET", "/sessions?limit=100", { token: people.priya.token });
  const alreadySeeded = (openSessions.body.sessions ?? []).length > 0;

  if (alreadySeeded) {
    log("  sessions already present — skipping");
  } else {
    const pythonListing = await listingOf(people.priya, "Python for absolute beginners");
    const guitarListing = await listingOf(people.sana, "Guitar: four chords and a campfire song");
    const mlListing = await listingOf(people.rahul, "Your first neural network, no maths degree needed");
    const speakingListing = await listingOf(people.neha, "Speaking to a room without freezing");

    // 1. REQUESTED — waiting on Priya to reply.
    await call("POST", "/sessions", {
      token: people.arjun.token,
      body: { listingId: pythonListing._id, message: "Free Thursday after 4? I've never written Python." },
    });
    log("  REQUESTED  Arjun → Priya (python)");

    // 2. ACCEPTED, nobody has confirmed yet.
    const accepted = await call("POST", "/sessions", {
      token: people.rahul.token,
      body: { listingId: guitarListing._id, message: "Complete beginner. Do I need to bring anything?" },
    });
    await call("POST", `/sessions/${accepted.body.session._id}/accept`, { token: people.sana.token });
    log("  ACCEPTED   Rahul → Sana (guitar)");

    // 3. ACCEPTED with one side confirmed — shows the half-confirmed state.
    const halfway = await call("POST", "/sessions", {
      token: people.sana.token,
      body: { listingId: mlListing._id, message: "Can we do this online on the weekend?" },
    });
    await call("POST", `/sessions/${halfway.body.session._id}/accept`, { token: people.rahul.token });
    await call("POST", `/sessions/${halfway.body.session._id}/confirm`, { token: people.rahul.token });
    log("  ACCEPTED   Sana → Rahul (ML) — teacher has confirmed, waiting on learner");

    // 4. COMPLETED — points settled, ledger written.
    const completed = await call("POST", "/sessions", {
      token: people.priya.token,
      body: { listingId: speakingListing._id, message: "Want to prep before the project review." },
    });
    const completedId = completed.body.session._id;
    await call("POST", `/sessions/${completedId}/accept`, { token: people.neha.token });
    await call("POST", `/sessions/${completedId}/confirm`, { token: people.neha.token });
    const settled = await call("POST", `/sessions/${completedId}/confirm`, { token: people.priya.token });
    log(
      `  COMPLETED  Priya → Neha (public speaking) — settled: ${settled.body.settled}, ` +
        `Neha earned ${settled.body.session?.pointsAwarded}`
    );

    // 5. DECLINED — a terminal state that isn't a success.
    const declined = await call("POST", "/sessions", {
      token: people.neha.token,
      body: { teacherId: people.arjun.id, skill: "soldering", message: "Any chance this week?" },
    });
    await call("POST", `/sessions/${declined.body.session._id}/decline`, { token: people.arjun.token });
    log("  DECLINED   Neha → Arjun (soldering)");

    // 6. A second completed session, a different pair. Two ranked mentors makes
    //    the leaderboard show an ordering rather than a single row, and gives the
    //    §6.2 unique-mentee-reach metric more than one mentor to average over.
    const secondCompleted = await call("POST", "/sessions", {
      token: people.arjun.token,
      body: { listingId: pythonListing._id, skill: "python basics", message: "Second attempt at Python." },
    });

    if (secondCompleted.status === 201) {
      const secondId = secondCompleted.body.session._id;
      await call("POST", `/sessions/${secondId}/accept`, { token: people.priya.token });
      await call("POST", `/sessions/${secondId}/confirm`, { token: people.priya.token });
      const secondSettled = await call("POST", `/sessions/${secondId}/confirm`, {
        token: people.arjun.token,
      });
      log(
        `  COMPLETED  Arjun → Priya (python) — Priya earned ${secondSettled.body.session?.pointsAwarded}`
      );

      // Clarity ratings (P2-05). Without at least one, the §6.2 clarity score is
      // null everywhere and the metric looks broken rather than unmeasured.
      const ratings = [
        { sessionId: completedId, token: people.priya.token, clarity: 5, comment: "Made the nerves part feel normal. Recording it back was the useful bit." },
        { sessionId: secondId, token: people.arjun.token, clarity: 4, comment: "Clear, though we ran out of time before functions." },
      ];

      for (const rating of ratings) {
        const res = await call("POST", `/sessions/${rating.sessionId}/feedback`, {
          token: rating.token,
          body: { clarity: rating.clarity, comment: rating.comment },
        });
        if (res.status === 201) log(`  RATED      ${rating.clarity}/5 clarity`);
      }
    }
  }

  log(`\nDone. Log in at ${BASE === "http://localhost:5000" ? "http://localhost:5173" : BASE} with:\n`);
  for (const student of STUDENTS) {
    log(`  ${student.key}@university.edu / ${PASSWORD}   (${student.name}, ${student.branch})`);
  }
  log("");
};

run().catch((error) => {
  console.error("\nDemo seed failed:", error.message);
  process.exit(1);
});
