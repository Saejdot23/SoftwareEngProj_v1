import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import SkillListing from "../models/SkillListing.js";
import { registerUser, auth, clearData, createListing } from "./helpers.js";

/**
 * P2-06 — search, filtering, and the indexes behind them.
 *
 * The Phase 1 search was an unindexed `$regex` scan over `title` alone. These
 * tests pin what replaced it: a weighted text index over title/tags/description,
 * a substring fallback for prefixes a word index cannot match, and the filters.
 */

beforeAll(async () => {
  await connectDB();
  // Text queries fail outright when the index is missing, so make sure it exists
  // before asserting on search behaviour rather than on index timing.
  await SkillListing.init();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

const browse = (user, query = {}) =>
  request(app).get("/api/v1/listings").set(auth(user.token)).query(query);

describe("Indexed search (P2-06)", () => {
  it("should find a listing by a word in its title", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({ owner: teacher, title: "Python for data analysis", tags: ["python"] });
    await createListing({ owner: teacher, title: "Acoustic guitar basics", tags: ["guitar"] });

    const { body } = await browse(seeker, { q: "python" });

    expect(body.search).toBe("text");
    expect(body.listings.map((l) => l.title)).toEqual(["Python for data analysis"]);
  });

  it("should find a listing by a tag, which the Phase 1 title-only search could not", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({
      owner: teacher,
      title: "Weekend crash course",
      tags: ["photography"],
    });

    const { body } = await browse(seeker, { q: "photography" });

    expect(body.totalListings).toBe(1);
    expect(body.listings[0].title).toBe("Weekend crash course");
  });

  it("should find a listing by a word in its description", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await request(app)
      .post("/api/v1/listings")
      .set(auth(teacher.token))
      .send({ title: "Maths help", description: "Especially eigenvectors and diagonalisation" });

    const { body } = await browse(seeker, { q: "eigenvectors" });

    expect(body.totalListings).toBe(1);
  });

  it("should fall back to a substring match for a prefix a word index cannot see", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({ owner: teacher, title: "Python for beginners", tags: ["python"] });

    // "pyth" is not a term, so the text index legitimately finds nothing. Students
    // type prefixes, so the search box must not look broken.
    const { body } = await browse(seeker, { q: "pyth" });

    expect(body.search).toBe("substring");
    expect(body.totalListings).toBe(1);
  });

  it("should rank title matches above description matches when sorting by relevance", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await request(app)
      .post("/api/v1/listings")
      .set(auth(teacher.token))
      .send({ title: "General study skills", description: "I can also help with calculus" });

    await request(app)
      .post("/api/v1/listings")
      .set(auth(teacher.token))
      .send({ title: "Calculus intensive", description: "Limits and derivatives" });

    const { body } = await browse(seeker, { q: "calculus", sort: "relevance" });

    expect(body.totalListings).toBe(2);
    // The index weights title 10× description, so the titled match leads.
    expect(body.listings[0].title).toBe("Calculus intensive");
  });

  it("should treat regex metacharacters in a query as literal text", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({ owner: teacher, title: "C++ fundamentals", tags: ["cpp"] });

    // Reaches the substring fallback, where an unescaped `.*(` would be a pattern.
    const res = await browse(seeker, { q: ".*(" });

    expect(res.status).toBe(200);
    expect(res.body.totalListings).toBe(0);
  });

  it("should return the whole active set when no query is given", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({ owner: teacher, title: "One", tags: ["a"] });
    await createListing({ owner: teacher, title: "Two", tags: ["b"] });

    const { body } = await browse(seeker);

    expect(body.search).toBe("none");
    expect(body.totalListings).toBe(2);
  });
});

describe("Filtering (P2-06)", () => {
  it("should filter to a single tag", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({ owner: teacher, title: "Python", tags: ["python", "data"] });
    await createListing({ owner: teacher, title: "Guitar", tags: ["guitar"] });

    const { body } = await browse(seeker, { tag: "data" });

    expect(body.listings.map((l) => l.title)).toEqual(["Python"]);
  });

  it("should treat several comma-separated tags as any-of, broadening the result", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({ owner: teacher, title: "Python", tags: ["python"] });
    await createListing({ owner: teacher, title: "Guitar", tags: ["guitar"] });
    await createListing({ owner: teacher, title: "Welding", tags: ["welding"] });

    const { body } = await browse(seeker, { tag: "python,guitar" });

    expect(body.totalListings).toBe(2);
    expect(body.listings.map((l) => l.title).sort()).toEqual(["Guitar", "Python"]);
  });

  it("should filter by mode", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({ owner: teacher, title: "Online only", tags: [], mode: "ONLINE" });
    await createListing({ owner: teacher, title: "In person", tags: [], mode: "IN_PERSON" });

    const { body } = await browse(seeker, { mode: "IN_PERSON" });

    expect(body.listings.map((l) => l.title)).toEqual(["In person"]);
  });

  it("should combine a search term with a filter", async () => {
    const teacher = await registerUser();
    const seeker = await registerUser();

    await createListing({ owner: teacher, title: "Python online", tags: ["python"], mode: "ONLINE" });
    await createListing({
      owner: teacher,
      title: "Python in person",
      tags: ["python"],
      mode: "IN_PERSON",
    });

    const { body } = await browse(seeker, { q: "python", mode: "ONLINE" });

    expect(body.totalListings).toBe(1);
    expect(body.listings[0].title).toBe("Python online");
  });

  it("should scope to the caller's own listings with mine=true", async () => {
    const mine = await registerUser();
    const theirs = await registerUser();

    await createListing({ owner: mine, title: "Mine", tags: [] });
    await createListing({ owner: theirs, title: "Theirs", tags: [] });

    const { body } = await browse(mine, { mine: "true" });

    expect(body.listings.map((l) => l.title)).toEqual(["Mine"]);
  });

  it("should reject an unknown mode rather than ignoring it", async () => {
    const seeker = await registerUser();

    const res = await browse(seeker, { mode: "TELEPATHY" });

    expect(res.status).toBe(400);
  });
});

describe("Search indexes exist (P2-06)", () => {
  it("should have the weighted text index the search path depends on", async () => {
    const indexes = await SkillListing.collection.indexes();
    const text = indexes.find((index) => index.name === "listing_search");

    expect(text).toBeDefined();
    expect(text.weights).toMatchObject({ title: 10, tags: 5, description: 1 });
  });

  it("should have compound indexes covering the browse filters", async () => {
    const indexes = await SkillListing.collection.indexes();
    const keys = indexes.map((index) => JSON.stringify(index.key));

    // Each filter combination the controller can build needs a servable index —
    // P3-01 audits these with explain(), this asserts they are present at all.
    expect(keys).toContain(JSON.stringify({ isActive: 1, createdAt: -1 }));
    expect(keys).toContain(JSON.stringify({ isActive: 1, tags: 1, createdAt: -1 }));
    expect(keys).toContain(JSON.stringify({ isActive: 1, mode: 1, createdAt: -1 }));
    expect(keys).toContain(JSON.stringify({ ownerId: 1, isActive: 1, createdAt: -1 }));
  });
});
