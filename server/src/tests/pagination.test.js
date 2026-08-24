import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import Channel from "../models/Channel.js";
import Message from "../models/Message.js";
import { runSeed } from "../scripts/seed.js";
import { registerUser, auth, clearData, channelBySlug } from "./helpers.js";

/**
 * P3-01 — cursor pagination for channel messages.
 *
 * `docs/SCALE.md` carries the `explain()` evidence for *why* this replaced offset
 * paging. These tests pin the *behaviour* that evidence assumed, because the
 * performance argument only holds if the contract does:
 *
 *  - a cursor walks history without repeating or skipping a message,
 *  - it stays stable when new messages arrive mid-walk (the thing offsets get
 *    wrong, and the reason a chat log is the wrong shape for `skip`),
 *  - `hasMore` is honest at the boundary, including the exact-multiple case where
 *    an off-by-one shows up as a phantom extra page.
 */

let token;
let generalId;

beforeAll(async () => {
  await connectDB();
  // Seeded through the real script for the same reason api.test.js does it: the
  // canonical channel set lives in one place (ADR-002).
  await Channel.deleteMany({});
  await runSeed();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
  const user = await registerUser();
  token = user.token;
  generalId = String((await channelBySlug("general"))._id);
});

/** Post `count` messages in order, so `_id` order matches send order. */
const postMessages = async (count, prefix = "m") => {
  const ids = [];
  for (let i = 1; i <= count; i += 1) {
    const res = await request(app)
      .post(`/api/v1/channels/${generalId}/messages`)
      .set(auth(token))
      .send({ content: `${prefix}${i}` });
    ids.push(res.body.message._id);
  }
  return ids;
};

const fetchPage = (query = {}) =>
  request(app).get(`/api/v1/channels/${generalId}/messages`).set(auth(token)).query(query);

/** Walk the whole history one batch at a time, oldest-last, following the cursor. */
const walkAll = async (limit) => {
  const seen = [];
  let before;
  let guard = 0;

  for (;;) {
    guard += 1;
    if (guard > 50) throw new Error("cursor walk did not terminate");

    const { body } = await fetchPage(before ? { limit, before } : { limit });
    // Each batch arrives oldest → newest, and each batch is older than the last.
    seen.unshift(...body.messages.map((m) => m.content));

    if (!body.hasMore) return seen;
    before = body.nextBefore;
    expect(before).toBeTruthy();
  }
};

describe("Cursor pagination (P3-01)", () => {
  it("should return the newest batch, oldest-first for rendering", async () => {
    await postMessages(5);

    const { status, body } = await fetchPage({ limit: 2 });

    expect(status).toBe(200);
    expect(body.messages.map((m) => m.content)).toEqual(["m4", "m5"]);
    expect(body.hasMore).toBe(true);
    expect(body.limit).toBe(2);
  });

  it("should hand back a cursor that fetches strictly older messages", async () => {
    await postMessages(5);

    const first = await fetchPage({ limit: 2 });
    const second = await fetchPage({ limit: 2, before: first.body.nextBefore });

    expect(second.body.messages.map((m) => m.content)).toEqual(["m2", "m3"]);
    // No overlap: the whole point of a cursor over an offset.
    expect(second.body.messages.map((m) => m._id)).not.toContain(first.body.messages[0]._id);
  });

  it("should cover every message exactly once when walking the full history", async () => {
    await postMessages(17);

    const walked = await walkAll(5);

    expect(walked).toHaveLength(17);
    expect(new Set(walked).size).toBe(17);
    expect(walked).toEqual(Array.from({ length: 17 }, (_, i) => `m${i + 1}`));
  });

  it("should report hasMore false and a null cursor on the last batch", async () => {
    await postMessages(3);

    const { body } = await fetchPage({ limit: 10 });

    expect(body.messages).toHaveLength(3);
    expect(body.hasMore).toBe(false);
    expect(body.nextBefore).toBeNull();
  });

  it("should not claim another page when the history is an exact multiple of the limit", async () => {
    // The classic off-by-one. `limit + 1` is fetched to detect more; with exactly
    // `limit` messages left there is no extra row, so `hasMore` must be false —
    // otherwise the UI shows a "load older" button that returns nothing.
    await postMessages(4);

    const { body } = await fetchPage({ limit: 4 });

    expect(body.messages).toHaveLength(4);
    expect(body.hasMore).toBe(false);
    expect(body.nextBefore).toBeNull();
  });

  it("should keep a walk stable when new messages arrive between requests", async () => {
    await postMessages(6, "old");

    const first = await fetchPage({ limit: 3 });
    expect(first.body.messages.map((m) => m.content)).toEqual(["old4", "old5", "old6"]);

    // Two arrive while the reader is looking at the first batch. Under offset
    // paging this shifts every offset by two, so page 2 would repeat old3 and
    // old4 and the reader would never see old1. The cursor is anchored to an id.
    await postMessages(2, "new");

    const second = await fetchPage({ limit: 3, before: first.body.nextBefore });

    expect(second.body.messages.map((m) => m.content)).toEqual(["old1", "old2", "old3"]);
    expect(second.body.hasMore).toBe(false);
  });

  it("should return an empty batch for a cursor older than every message", async () => {
    await postMessages(2);

    // An id that sorts below every real one, which is what a client holds after
    // reaching the start of history.
    const ancient = new mongoose.Types.ObjectId("000000000000000000000000");
    const { status, body } = await fetchPage({ before: String(ancient) });

    expect(status).toBe(200);
    expect(body.messages).toEqual([]);
    expect(body.hasMore).toBe(false);
    expect(body.nextBefore).toBeNull();
  });

  it("should scope a cursor to its own channel", async () => {
    const lendingId = String((await channelBySlug("lending"))._id);

    await postMessages(3, "general");
    for (const content of ["lend1", "lend2"]) {
      await request(app)
        .post(`/api/v1/channels/${lendingId}/messages`)
        .set(auth(token))
        .send({ content });
    }

    const { body } = await request(app)
      .get(`/api/v1/channels/${lendingId}/messages`)
      .set(auth(token))
      .query({ limit: 10 });

    expect(body.messages.map((m) => m.content)).toEqual(["lend1", "lend2"]);
  });

  it("should reject a malformed cursor rather than ignoring it", async () => {
    await postMessages(2);

    const { status, body } = await fetchPage({ before: "not-an-object-id" });

    // Silently dropping a bad cursor would return the newest batch, which reads
    // to the client as history looping back on itself.
    expect(status).toBe(400);
    expect(body.success).toBe(false);
  });

  it("should cap the page size so one request cannot ask for the whole channel", async () => {
    const { status } = await fetchPage({ limit: 500 });
    expect(status).toBe(400);
  });

  it("should no longer return a total count", async () => {
    await postMessages(3);

    const { body } = await fetchPage({ limit: 2 });

    // Deliberate: `countDocuments` on a channel is O(channel) and was being paid
    // on every page. docs/SCALE.md measures it at 41,912 index keys per page at
    // audit scale. `hasMore` answers the only question the UI asks.
    expect(body.totalMessages).toBeUndefined();
    expect(body.totalPages).toBeUndefined();
  });
});

describe("Message pagination index (P3-01)", () => {
  it("should serve the cursor query from an index with no in-memory sort", async () => {
    await Message.init();
    await postMessages(5);

    const explain = await Message.find({ channelId: generalId })
      .sort({ _id: -1 })
      .limit(6)
      .explain("executionStats");

    const plan = JSON.stringify(explain.queryPlanner.winningPlan);

    // The performance claim in docs/SCALE.md rests on this plan shape. If someone
    // removes the index, the query still *works* — it just quietly starts sorting
    // in memory, which is exactly the regression a test should catch.
    expect(plan).toContain("IXSCAN");
    expect(plan).toContain("channelId_1__id_-1");
    expect(plan).not.toContain('"stage":"SORT"');
    expect(plan).not.toContain("COLLSCAN");
  });
});
