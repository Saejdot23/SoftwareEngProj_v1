import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import Channel from "../models/Channel.js";
import ItemPost from "../models/ItemPost.js";
import User from "../models/User.js";
import { runSeed } from "../scripts/seed.js";
import { registerUser, auth, clearData, channelBySlug } from "./helpers.js";

beforeAll(async () => {
  await connectDB();
  await Channel.deleteMany({});
  await runSeed();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

describe("Item posts — creation (P1-08)", () => {
  it("should take the kind from the channel, not the request body", async () => {
    const author = await registerUser();
    const lending = await channelBySlug("lending");

    const res = await request(app)
      .post(`/api/v1/channels/${lending._id}/items`)
      .set(auth(author.token))
      // A caller trying to mislabel their post as LOST must not succeed —
      // §6.2 counts resolution per type, so the label has to be trustworthy.
      .send({ title: "Lending my TI-84 calculator", kind: "LOST" });

    expect(res.status).toBe(201);
    expect(res.body.item.kind).toBe("LENDING");
    expect(res.body.item.status).toBe("OPEN");
    expect(res.body.item.resolvedAt).toBeNull();
  });

  it("should file each channel's posts under its own kind", async () => {
    const author = await registerUser();

    for (const [slug, kind] of [
      ["lending", "LENDING"],
      ["borrowing", "BORROWING"],
      ["lost", "LOST"],
      ["found", "FOUND"],
    ]) {
      const channel = await channelBySlug(slug);
      const res = await request(app)
        .post(`/api/v1/channels/${channel._id}/items`)
        .set(auth(author.token))
        .send({ title: `A ${slug} post about a water bottle` });

      expect(res.status).toBe(201);
      expect(res.body.item.kind).toBe(kind);
    }
  });

  it("should refuse item posts in a discussion-only channel", async () => {
    const author = await registerUser();
    const general = await channelBySlug("general");

    const res = await request(app)
      .post(`/api/v1/channels/${general._id}/items`)
      .set(auth(author.token))
      .send({ title: "This does not belong here" });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("discussion channel");
  });

  it("should require authentication", async () => {
    const lending = await channelBySlug("lending");
    const res = await request(app)
      .post(`/api/v1/channels/${lending._id}/items`)
      .send({ title: "Anonymous post attempt" });

    expect(res.status).toBe(401);
  });
});

describe("Item posts — resolution (P1-08)", () => {
  let author;
  let lendingId;
  let itemId;

  beforeEach(async () => {
    author = await registerUser();
    lendingId = (await channelBySlug("lending"))._id.toString();

    const created = await request(app)
      .post(`/api/v1/channels/${lendingId}/items`)
      .set(auth(author.token))
      .send({ title: "Lending a lab coat", description: "Size M, free for a week." });

    itemId = created.body.item._id;
  });

  it("should let the author resolve, stamping who and when", async () => {
    const res = await request(app)
      .patch(`/api/v1/items/${itemId}/resolve`)
      .set(auth(author.token));

    expect(res.status).toBe(200);
    expect(res.body.item.status).toBe("RESOLVED");
    expect(res.body.item.resolvedAt).not.toBeNull();
    expect(res.body.item.resolvedBy.id ?? res.body.item.resolvedBy._id).toBeTruthy();
  });

  it("should return 403 for a stranger", async () => {
    const stranger = await registerUser();

    const res = await request(app)
      .patch(`/api/v1/items/${itemId}/resolve`)
      .set(auth(stranger.token));

    expect(res.status).toBe(403);

    const untouched = await ItemPost.findById(itemId).lean();
    expect(untouched.status).toBe("OPEN");
  });

  it("should let an admin resolve someone else's post", async () => {
    const admin = await registerUser();
    await User.updateOne({ _id: admin.id }, { $set: { role: "ADMIN" } });

    const res = await request(app)
      .patch(`/api/v1/items/${itemId}/resolve`)
      .set(auth(admin.token));

    expect(res.status).toBe(200);
    expect(res.body.item.status).toBe("RESOLVED");
    // resolvedBy records the admin, not the author (§6.2 attribution).
    expect(String(res.body.item.resolvedBy._id)).toBe(String(admin.id));
  });

  it("should be one-way — resolving twice fails", async () => {
    await request(app).patch(`/api/v1/items/${itemId}/resolve`).set(auth(author.token));

    const second = await request(app)
      .patch(`/api/v1/items/${itemId}/resolve`)
      .set(auth(author.token));

    expect(second.status).toBe(400);
    expect(second.body.message).toContain("already resolved");
  });

  it("should not double-count under a concurrent resolve", async () => {
    const [a, b] = await Promise.all([
      request(app).patch(`/api/v1/items/${itemId}/resolve`).set(auth(author.token)),
      request(app).patch(`/api/v1/items/${itemId}/resolve`).set(auth(author.token)),
    ]);

    // Exactly one wins; the transition is matched on status: OPEN.
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 400]);

    const resolved = await ItemPost.countDocuments({ status: "RESOLVED" });
    expect(resolved).toBe(1);
  });
});

describe("Item posts — the §6.2 counts (P1-08)", () => {
  it("should report resolved vs posted for the channel", async () => {
    const author = await registerUser();
    const lendingId = (await channelBySlug("lending"))._id.toString();

    const ids = [];
    for (const title of ["Lending a stapler", "Lending a monitor", "Lending a bike pump"]) {
      const res = await request(app)
        .post(`/api/v1/channels/${lendingId}/items`)
        .set(auth(author.token))
        .send({ title });
      ids.push(res.body.item._id);
    }

    await request(app).patch(`/api/v1/items/${ids[0]}/resolve`).set(auth(author.token));

    const feed = await request(app)
      .get(`/api/v1/channels/${lendingId}/items`)
      .set(auth(author.token));

    expect(feed.status).toBe(200);
    expect(feed.body.totalItems).toBe(3);
    expect(feed.body.openCount).toBe(2);
    expect(feed.body.resolvedCount).toBe(1);

    const openOnly = await request(app)
      .get(`/api/v1/channels/${lendingId}/items?status=OPEN`)
      .set(auth(author.token));
    expect(openOnly.body.items).toHaveLength(2);
  });

  it("should paginate the item feed newest-first", async () => {
    const author = await registerUser();
    const lostId = (await channelBySlug("lost"))._id.toString();

    for (const title of ["Lost my ID card", "Lost my umbrella", "Lost my earphones"]) {
      await request(app)
        .post(`/api/v1/channels/${lostId}/items`)
        .set(auth(author.token))
        .send({ title });
    }

    const res = await request(app)
      .get(`/api/v1/channels/${lostId}/items?page=1&limit=2`)
      .set(auth(author.token));

    expect(res.body.items).toHaveLength(2);
    expect(res.body.totalPages).toBe(2);
    expect(res.body.items[0].title).toBe("Lost my earphones");
  });
});
