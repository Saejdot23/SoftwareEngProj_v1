import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import { registerUser, auth, clearData, createListing } from "./helpers.js";

/**
 * P2-01 — tag-overlap recommendations.
 *
 *     score = | user.skillsWanted ∩ listing.tags |
 *
 * A plain heuristic and deliberately nothing more: §5.2 disclaims
 * personalisation and §4.3 rules out ML matching. These tests pin the ranking, the
 * exclusions, and both fallbacks.
 */

beforeAll(async () => {
  await connectDB();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

const recommended = (user, query = {}) =>
  request(app).get("/api/v1/listings/recommended").set(auth(user.token)).query(query);

describe("Tag-overlap ranking (P2-01)", () => {
  it("should rank listings by how many wanted tags they match", async () => {
    const learner = await registerUser({ skillsWanted: ["python", "rust", "guitar"] });
    const teacher = await registerUser();

    await createListing({ owner: teacher, title: "One match", tags: ["python"] });
    await createListing({ owner: teacher, title: "Three matches", tags: ["python", "rust", "guitar"] });
    await createListing({ owner: teacher, title: "Two matches", tags: ["rust", "guitar", "welding"] });

    const res = await recommended(learner);

    expect(res.status).toBe(200);
    expect(res.body.basis).toBe("overlap");
    expect(res.body.listings.map((l) => l.title)).toEqual([
      "Three matches",
      "Two matches",
      "One match",
    ]);
    expect(res.body.listings.map((l) => l.matchScore)).toEqual([3, 2, 1]);
  });

  it("should report which tags matched, so a recommendation is explainable", async () => {
    const learner = await registerUser({ skillsWanted: ["python", "rust"] });
    const teacher = await registerUser();

    await createListing({ owner: teacher, title: "Systems", tags: ["rust", "c", "python"] });

    const { body } = await recommended(learner);

    expect(body.listings).toHaveLength(1);
    expect([...body.listings[0].matchedTags].sort()).toEqual(["python", "rust"]);
    expect(body.skillsWanted).toEqual(["python", "rust"]);
  });

  it("should break ties on recency, newest first", async () => {
    const learner = await registerUser({ skillsWanted: ["python"] });
    const teacher = await registerUser();

    await createListing({ owner: teacher, title: "Older", tags: ["python"] });
    await createListing({ owner: teacher, title: "Newer", tags: ["python"] });

    const { body } = await recommended(learner);

    expect(body.listings.map((l) => l.matchScore)).toEqual([1, 1]);
    expect(body.listings.map((l) => l.title)).toEqual(["Newer", "Older"]);
  });

  it("should exclude the caller's own listings", async () => {
    const learner = await registerUser({ skillsWanted: ["python"] });
    const teacher = await registerUser();

    await createListing({ owner: learner, title: "My own python listing", tags: ["python"] });
    await createListing({ owner: teacher, title: "Someone else's", tags: ["python"] });

    const { body } = await recommended(learner);

    expect(body.listings.map((l) => l.title)).toEqual(["Someone else's"]);
  });

  it("should exclude listings with no overlap at all", async () => {
    const learner = await registerUser({ skillsWanted: ["python"] });
    const teacher = await registerUser();

    await createListing({ owner: teacher, title: "Matches", tags: ["python"] });
    await createListing({ owner: teacher, title: "Unrelated", tags: ["welding"] });

    const { body } = await recommended(learner);

    expect(body.totalListings).toBe(1);
    expect(body.listings.map((l) => l.title)).toEqual(["Matches"]);
  });

  it("should ignore soft-deleted listings", async () => {
    const learner = await registerUser({ skillsWanted: ["python"] });
    const teacher = await registerUser();

    const listing = await createListing({ owner: teacher, title: "Removed", tags: ["python"] });
    await request(app).delete(`/api/v1/listings/${listing._id}`).set(auth(teacher.token));

    const { body } = await recommended(learner);

    expect(body.totalListings).toBe(0);
  });

  it("should populate the owner as a public profile, never leaking an email", async () => {
    const learner = await registerUser({ skillsWanted: ["python"] });
    const teacher = await registerUser();

    await createListing({ owner: teacher, title: "Python", tags: ["python"] });

    const { body } = await recommended(learner);
    const owner = body.listings[0].ownerId;

    expect(owner.name).toBeDefined();
    expect(owner.email).toBeUndefined();
    expect(owner.password).toBeUndefined();
  });
});

describe("Recommendation fallbacks (P2-01)", () => {
  it("should fall back to recent listings when the want-list is empty", async () => {
    const learner = await registerUser({ skillsWanted: [] });
    const teacher = await registerUser();

    await createListing({ owner: teacher, title: "First", tags: ["python"] });
    await createListing({ owner: teacher, title: "Second", tags: ["welding"] });

    const { body } = await recommended(learner);

    expect(body.basis).toBe("recent");
    expect(body.reason).toMatch(/skills you want to learn/i);
    expect(body.listings.map((l) => l.title)).toEqual(["Second", "First"]);
  });

  it("should fall back to recent listings when nobody teaches what the learner wants", async () => {
    // The §10 low-mentor-supply risk in miniature: an accurate empty page is
    // useless, so the surface degrades to discovery instead of showing nothing.
    const learner = await registerUser({ skillsWanted: ["quantum-basket-weaving"] });
    const teacher = await registerUser();

    await createListing({ owner: teacher, title: "Python", tags: ["python"] });

    const { body } = await recommended(learner);

    expect(body.basis).toBe("recent");
    expect(body.reason).toMatch(/Nobody is offering/i);
    expect(body.listings.map((l) => l.title)).toEqual(["Python"]);
    expect(body.skillsWanted).toEqual(["quantum-basket-weaving"]);
  });

  it("should not fall back to the caller's own listings", async () => {
    const learner = await registerUser({ skillsWanted: [] });

    await createListing({ owner: learner, title: "Mine", tags: ["python"] });

    const { body } = await recommended(learner);

    expect(body.basis).toBe("recent");
    expect(body.totalListings).toBe(0);
  });

  it("should return an empty ranked page rather than an error when there is nothing at all", async () => {
    const learner = await registerUser({ skillsWanted: ["python"] });

    const res = await recommended(learner);

    expect(res.status).toBe(200);
    expect(res.body.listings).toEqual([]);
    expect(res.body.totalListings).toBe(0);
  });
});

describe("Recommendation access and paging (P2-01)", () => {
  it("should require authentication — the ranking is per-user", async () => {
    const res = await request(app).get("/api/v1/listings/recommended");
    expect(res.status).toBe(401);
  });

  it("should not be shadowed by the /:listingId route", async () => {
    const learner = await registerUser({ skillsWanted: ["python"] });

    const res = await recommended(learner);

    // "recommended" parsed as an object id would be a 400 from the validator.
    expect(res.status).toBe(200);
  });

  it("should page without repeating a listing", async () => {
    const learner = await registerUser({ skillsWanted: ["python"] });
    const teacher = await registerUser();

    for (let i = 0; i < 5; i += 1) {
      await createListing({ owner: teacher, title: `Listing ${i}`, tags: ["python"] });
    }

    const first = await recommended(learner, { page: 1, limit: 2 });
    const second = await recommended(learner, { page: 2, limit: 2 });

    expect(first.body.totalListings).toBe(5);
    expect(first.body.totalPages).toBe(3);
    expect(first.body.listings).toHaveLength(2);

    const firstIds = first.body.listings.map((l) => l._id);
    const secondIds = second.body.listings.map((l) => l._id);
    expect(firstIds.some((id) => secondIds.includes(id))).toBe(false);
  });
});
