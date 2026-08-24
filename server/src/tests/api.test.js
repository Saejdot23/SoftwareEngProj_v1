import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import Channel from "../models/Channel.js";
import Message from "../models/Message.js";
import PointsTransaction from "../models/PointsTransaction.js";
import { runSeed } from "../scripts/seed.js";
import { POINTS } from "../config/points.js";
import { registerUser, auth, clearData, channelBySlug } from "./helpers.js";

beforeAll(async () => {
  await connectDB();
  // Seed through the real script, so the tests and `npm run seed` can never
  // disagree about what the canonical channel set is (ADR-002).
  await Channel.deleteMany({});
  await runSeed();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

describe("Authentication API", () => {
  const testUser = {
    name: "Alex Mercer",
    email: "alex@university.edu",
    password: "securepassword123",
    university: "State University",
    branch: "Computer Science",
    year: 3,
  };

  it("should register a new user successfully", async () => {
    const res = await request(app).post("/api/v1/auth/register").send(testUser);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.user.email).toBe(testUser.email.toLowerCase());
    expect(res.body.user).not.toHaveProperty("password");
    expect(res.body.user).not.toHaveProperty("refreshToken");
    expect(res.body).toHaveProperty("accessToken");
    expect(res.body).toHaveProperty("refreshToken");
  });

  it("should grant the signup seed balance and log it in the ledger", async () => {
    const res = await request(app).post("/api/v1/auth/register").send(testUser);

    expect(res.body.user.pointsBalance).toBe(POINTS.SIGNUP_SEED_GRANT);

    // ADR-003: the grant is a ledger movement like any other, not a magic number
    // written straight onto the account.
    const rows = await PointsTransaction.find({ userId: res.body.user.id }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("SIGNUP_GRANT");
    expect(rows[0].amount).toBe(POINTS.SIGNUP_SEED_GRANT);
    expect(rows[0].balanceAfter).toBe(POINTS.SIGNUP_SEED_GRANT);
  });

  it("should accept `department` as a legacy alias for `branch`", async () => {
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ ...testUser, branch: undefined, department: "Electronics" });

    expect(res.status).toBe(201);
    expect(res.body.user.branch).toBe("Electronics");
  });

  it("should reject duplicate email registration", async () => {
    await request(app).post("/api/v1/auth/register").send(testUser);
    const res = await request(app).post("/api/v1/auth/register").send(testUser);

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain("registered");
  });

  it("should fail validation with invalid details during registration", async () => {
    const res = await request(app).post("/api/v1/auth/register").send({
      name: "",
      email: "not-an-email",
      password: "123",
    });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.errors.length).toBeGreaterThan(0);
  });

  it("should login registered user and return tokens", async () => {
    await request(app).post("/api/v1/auth/register").send(testUser);

    const res = await request(app).post("/api/v1/auth/login").send({
      email: testUser.email,
      password: testUser.password,
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body).toHaveProperty("accessToken");
    expect(res.body).toHaveProperty("refreshToken");
  });

  it("should reject invalid login credentials", async () => {
    await request(app).post("/api/v1/auth/register").send(testUser);

    const res = await request(app).post("/api/v1/auth/login").send({
      email: testUser.email,
      password: "wrongpassword",
    });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain("Invalid email or password");
  });

  it("should block unauthenticated requests to protected profile route", async () => {
    const res = await request(app).get("/api/v1/users/me");
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it("should allow profile retrieval with valid token", async () => {
    const { token } = await registerUser({ name: "Alex Mercer" });

    const res = await request(app).get("/api/v1/users/me").set(auth(token));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.user.name).toBe("Alex Mercer");
  });
});

describe("Profile editing", () => {
  it("should update branch and skill lists", async () => {
    const { token } = await registerUser();

    const res = await request(app)
      .patch("/api/v1/users/me")
      .set(auth(token))
      .send({
        branch: "Mechanical",
        skillsOffered: ["Guitar", "  Python  "],
        skillsWanted: ["Public Speaking"],
      });

    expect(res.status).toBe(200);
    expect(res.body.user.branch).toBe("Mechanical");
    // Tags normalise to trimmed lowercase, so P2-01 can match by equality.
    expect(res.body.user.skillsOffered).toEqual(["guitar", "python"]);
    expect(res.body.user.skillsWanted).toEqual(["public speaking"]);
  });

  it("should ignore attempts to self-award points or escalate role", async () => {
    const { token, id } = await registerUser();

    const res = await request(app)
      .patch("/api/v1/users/me")
      .set(auth(token))
      .send({ name: "Renamed", pointsBalance: 9999, role: "ADMIN" });

    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe("Renamed");
    expect(res.body.user.pointsBalance).toBe(POINTS.SIGNUP_SEED_GRANT);
    expect(res.body.user.role).toBe("USER");

    const me = await request(app).get(`/api/v1/users/${id}`).set(auth(token));
    expect(me.body.user).not.toHaveProperty("email");
  });
});

describe("Channels and Messages API", () => {
  let token;
  let generalId;

  beforeEach(async () => {
    const registered = await registerUser();
    token = registered.token;
    generalId = (await channelBySlug("general"))._id.toString();
  });

  it("should fetch the five canonical active channels", async () => {
    const res = await request(app).get("/api/v1/channels").set(auth(token));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.channels.length).toBe(5);

    // ADR-002: the proposal's taxonomy, with lost and found kept apart so §6.2
    // can be measured per type.
    expect(res.body.channels.map((c) => c.slug).sort()).toEqual([
      "borrowing",
      "found",
      "general",
      "lending",
      "lost",
    ]);
  });

  it("should block channel retrieval for unauthenticated users", async () => {
    const res = await request(app).get("/api/v1/channels");
    expect(res.status).toBe(401);
  });

  it("should send and persist a message in a channel", async () => {
    const messageContent = "Hello campus! Let's build UniVerse!";

    const res = await request(app)
      .post(`/api/v1/channels/${generalId}/messages`)
      .set(auth(token))
      .send({ content: messageContent });

    expect(res.status).toBe(201);
    expect(res.body.message.content).toBe(messageContent);
    expect(res.body.message.channelId).toBe(generalId);

    const dbMessage = await Message.findById(res.body.message._id);
    expect(dbMessage).not.toBeNull();
    expect(dbMessage.content).toBe(messageContent);
  });

  it("should reject empty messages", async () => {
    const res = await request(app)
      .post(`/api/v1/channels/${generalId}/messages`)
      .set(auth(token))
      .send({ content: "   " });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("should fetch a batch of channel messages in chronological order", async () => {
    for (let i = 1; i <= 3; i++) {
      await request(app)
        .post(`/api/v1/channels/${generalId}/messages`)
        .set(auth(token))
        .send({ content: `Message #${i}` });
    }

    // `limit` only — P3-01 replaced `page` with a `before` cursor. The cursor
    // contract itself is covered in `pagination.test.js`; this stays as the
    // smoke-level check that the endpoint still returns a renderable batch.
    const res = await request(app)
      .get(`/api/v1/channels/${generalId}/messages?limit=2`)
      .set(auth(token));

    expect(res.status).toBe(200);
    expect(res.body.messages.length).toBe(2);
    // The newest two, reversed for rendering oldest-to-newest.
    expect(res.body.messages[0].content).toBe("Message #2");
    expect(res.body.messages[1].content).toBe("Message #3");
    expect(res.body.hasMore).toBe(true);
  });
});

describe("Health probe", () => {
  it("should report ok with database status while connected", async () => {
    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.db).toBe("connected");
    expect(typeof res.body.uptimeSeconds).toBe("number");
  });
});
