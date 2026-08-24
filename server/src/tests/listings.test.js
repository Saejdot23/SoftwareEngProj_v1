import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import SkillListing from "../models/SkillListing.js";
import { registerUser, auth, clearData } from "./helpers.js";

beforeAll(async () => {
  await connectDB();
});

afterAll(async () => {
  await disconnectDB();
});

beforeEach(async () => {
  await clearData();
});

describe("Skill listings — CRUD (P1-05)", () => {
  it("should create a listing owned by the caller with normalised tags", async () => {
    const owner = await registerUser();

    const res = await request(app)
      .post("/api/v1/listings")
      .set(auth(owner.token))
      .send({
        title: "Intro to Python",
        description: "Loops, lists, and enough syntax to be dangerous.",
        tags: ["Python", " Programming "],
        mode: "IN_PERSON",
      });

    expect(res.status).toBe(201);
    expect(res.body.listing.title).toBe("Intro to Python");
    expect(res.body.listing.tags).toEqual(["python", "programming"]);
    expect(res.body.listing.ownerId.name).toBe(owner.user.name);
    // The owner is taken from the token, never from the body.
    expect(res.body.listing.ownerId).not.toHaveProperty("email");
  });

  it("should reject a listing with too short a title", async () => {
    const owner = await registerUser();

    const res = await request(app)
      .post("/api/v1/listings")
      .set(auth(owner.token))
      .send({ title: "hi" });

    expect(res.status).toBe(400);
    expect(res.body.errors.length).toBeGreaterThan(0);
  });

  it("should require authentication to browse", async () => {
    const res = await request(app).get("/api/v1/listings");
    expect(res.status).toBe(401);
  });

  it("should paginate the browse feed newest-first", async () => {
    const owner = await registerUser();

    for (const title of ["First skill", "Second skill", "Third skill"]) {
      await request(app).post("/api/v1/listings").set(auth(owner.token)).send({ title });
    }

    const res = await request(app)
      .get("/api/v1/listings?page=1&limit=2")
      .set(auth(owner.token));

    expect(res.status).toBe(200);
    expect(res.body.listings).toHaveLength(2);
    expect(res.body.totalListings).toBe(3);
    expect(res.body.totalPages).toBe(2);
    expect(res.body.listings[0].title).toBe("Third skill");
  });

  it("should filter by tag and by search term", async () => {
    const owner = await registerUser();

    await request(app)
      .post("/api/v1/listings")
      .set(auth(owner.token))
      .send({ title: "Guitar for beginners", tags: ["guitar", "music"] });
    await request(app)
      .post("/api/v1/listings")
      .set(auth(owner.token))
      .send({ title: "Advanced calculus", tags: ["maths"] });

    const byTag = await request(app).get("/api/v1/listings?tag=MUSIC").set(auth(owner.token));
    expect(byTag.body.listings).toHaveLength(1);
    expect(byTag.body.listings[0].title).toBe("Guitar for beginners");

    const byQuery = await request(app).get("/api/v1/listings?q=calculus").set(auth(owner.token));
    expect(byQuery.body.listings).toHaveLength(1);
    expect(byQuery.body.listings[0].title).toBe("Advanced calculus");
  });

  it("should not let a regex in the search term match everything", async () => {
    const owner = await registerUser();
    await request(app).post("/api/v1/listings").set(auth(owner.token)).send({ title: "Chemistry" });

    // Unescaped, ".*" would match every row. It must be treated as literal text.
    const res = await request(app).get("/api/v1/listings?q=.*").set(auth(owner.token));
    expect(res.body.listings).toHaveLength(0);
  });

  it("should scope `mine=true` to the caller's own listings", async () => {
    const owner = await registerUser();
    const other = await registerUser();

    await request(app).post("/api/v1/listings").set(auth(owner.token)).send({ title: "Mine only" });
    await request(app).post("/api/v1/listings").set(auth(other.token)).send({ title: "Theirs" });

    const res = await request(app).get("/api/v1/listings?mine=true").set(auth(owner.token));
    expect(res.body.listings).toHaveLength(1);
    expect(res.body.listings[0].title).toBe("Mine only");
  });
});

describe("Skill listings — ownership (P1-05)", () => {
  const createListing = async (token, title = "Editable skill") => {
    const res = await request(app).post("/api/v1/listings").set(auth(token)).send({ title });
    return res.body.listing._id;
  };

  it("should let the owner update their listing", async () => {
    const owner = await registerUser();
    const listingId = await createListing(owner.token);

    const res = await request(app)
      .patch(`/api/v1/listings/${listingId}`)
      .set(auth(owner.token))
      .send({ title: "Renamed skill", tags: ["Rust"] });

    expect(res.status).toBe(200);
    expect(res.body.listing.title).toBe("Renamed skill");
    expect(res.body.listing.tags).toEqual(["rust"]);
  });

  it("should return 403 when someone else tries to update it", async () => {
    const owner = await registerUser();
    const stranger = await registerUser();
    const listingId = await createListing(owner.token);

    const res = await request(app)
      .patch(`/api/v1/listings/${listingId}`)
      .set(auth(stranger.token))
      .send({ title: "Hijacked" });

    expect(res.status).toBe(403);

    const untouched = await SkillListing.findById(listingId).lean();
    expect(untouched.title).toBe("Editable skill");
  });

  it("should return 403 when someone else tries to delete it", async () => {
    const owner = await registerUser();
    const stranger = await registerUser();
    const listingId = await createListing(owner.token);

    const res = await request(app)
      .delete(`/api/v1/listings/${listingId}`)
      .set(auth(stranger.token));

    expect(res.status).toBe(403);

    const stillActive = await SkillListing.findById(listingId).lean();
    expect(stillActive.isActive).toBe(true);
  });

  it("should soft-delete so completed sessions keep their reference", async () => {
    const owner = await registerUser();
    const listingId = await createListing(owner.token);

    const res = await request(app)
      .delete(`/api/v1/listings/${listingId}`)
      .set(auth(owner.token));
    expect(res.status).toBe(200);

    // Gone from the feed and from direct reads...
    const browse = await request(app).get("/api/v1/listings").set(auth(owner.token));
    expect(browse.body.listings).toHaveLength(0);

    const single = await request(app)
      .get(`/api/v1/listings/${listingId}`)
      .set(auth(owner.token));
    expect(single.status).toBe(404);

    // ...but the row survives, so a Session pointing at it still resolves.
    const row = await SkillListing.findById(listingId).lean();
    expect(row).not.toBeNull();
    expect(row.isActive).toBe(false);
  });

  it("should 404 an unknown listing and 400 a malformed id", async () => {
    const owner = await registerUser();

    const missing = await request(app)
      .get("/api/v1/listings/64b7f1c2a1b2c3d4e5f60718")
      .set(auth(owner.token));
    expect(missing.status).toBe(404);

    const malformed = await request(app).get("/api/v1/listings/not-an-id").set(auth(owner.token));
    expect(malformed.status).toBe(400);
  });
});
