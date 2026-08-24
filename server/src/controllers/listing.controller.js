import SkillListing from "../models/SkillListing.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { PUBLIC_POPULATE_FIELDS } from "../utils/profile.js";

/** Escape user input before it reaches a regex, so `q` can't inject a pattern. */
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `tag=python,rust` → `["python", "rust"]`. Empty entries dropped. */
const parseTags = (value) =>
  String(value)
    .split(",")
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean);

/** POST /listings — publish a skill you can teach. */
export const createListing = asyncHandler(async (req, res) => {
  const { title, description, tags, mode } = req.body;

  const listing = await SkillListing.create({
    ownerId: req.user._id,
    title,
    description,
    tags,
    mode,
  });

  const populated = await SkillListing.findById(listing._id)
    .populate("ownerId", PUBLIC_POPULATE_FIELDS)
    .lean();

  res.status(201).json({ success: true, listing: populated });
});

/**
 * GET /listings — the Skill Swap marketplace (§4.1), searchable and filterable.
 *
 * Search (P2-06) runs against the `listing_search` text index over title, tags,
 * and description, weighted so a title match outranks a passing mention. That
 * replaces the Phase 1 `$regex` scan on `title` alone, which could not use an
 * index and could not see tags at all.
 *
 * A word-index has one real weakness for this use: it matches whole terms, so
 * "pyth" finds nothing. Students type prefixes. When a text search comes back
 * empty the query is retried as an escaped substring match — one extra query,
 * only ever on an empty result, and it keeps the search box from looking broken.
 */
export const getListings = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, tag, q, mine, mode, sort = "recent" } = req.query;
  const skip = (page - 1) * limit;

  const base = { isActive: true };

  if (mine === true || mine === "true") {
    base.ownerId = req.user._id;
  }
  if (tag) {
    const tags = parseTags(tag);
    // Several tags broaden rather than narrow — a learner picking "python, rust"
    // is describing interests, not demanding a listing that teaches both.
    if (tags.length === 1) base.tags = tags[0];
    else if (tags.length > 1) base.tags = { $in: tags };
  }
  if (mode) {
    base.mode = mode;
  }

  const term = q ? String(q).trim() : "";
  const wantsRelevance = sort === "relevance" && term;

  /** One page plus its total, for a given filter and sort. */
  const run = async (filter, { byRelevance = false } = {}) => {
    let query = SkillListing.find(filter);

    if (byRelevance) {
      query = query
        .select({ searchScore: { $meta: "textScore" } })
        .sort({ searchScore: { $meta: "textScore" }, createdAt: -1 });
    } else {
      query = query.sort({ createdAt: -1 });
    }

    const [listings, totalListings] = await Promise.all([
      query.skip(skip).limit(limit).populate("ownerId", PUBLIC_POPULATE_FIELDS).lean(),
      SkillListing.countDocuments(filter),
    ]);

    return { listings, totalListings };
  };

  let search = "none";
  let result;

  if (!term) {
    result = await run(base);
  } else {
    // Indexed term search first.
    try {
      result = await run({ ...base, $text: { $search: term } }, { byRelevance: wantsRelevance });
      search = "text";
    } catch (error) {
      // A `$text` query against a collection whose text index is still building
      // is an error, not an empty result. Search degrading to the slower path
      // beats search returning a 500 while an index warms up.
      console.error("Text search unavailable, falling back to substring:", error.message);
      result = { totalListings: 0 };
      search = "text-unavailable";
    }

    if (result.totalListings === 0) {
      // Prefix / partial fallback: a word index matches whole terms, so "pyth"
      // finds nothing, and students type prefixes. Unindexed, but only reached
      // when the indexed path found nothing, so it never runs on a hot query.
      const pattern = escapeRegex(term);
      result = await run({
        ...base,
        $or: [
          { title: { $regex: pattern, $options: "i" } },
          { description: { $regex: pattern, $options: "i" } },
          { tags: { $regex: pattern, $options: "i" } },
        ],
      });
      search = search === "text-unavailable" ? "substring-fallback" : "substring";
    }
  }

  res.status(200).json({
    success: true,
    page,
    limit,
    totalPages: Math.ceil(result.totalListings / limit),
    totalListings: result.totalListings,
    /** Which strategy answered, so a surprising result set is explainable. */
    search,
    listings: result.listings,
  });
});

/**
 * GET /listings/recommended — tag-overlap recommendations (P2-01).
 *
 *     score = | user.skillsWanted ∩ listing.tags |
 *
 * A plain heuristic, and deliberately nothing more: §5.2 explicitly disclaims
 * personalisation and §4.3 rules out ML matching. Set intersection over
 * normalised lowercase tags is the whole algorithm, which also means a student
 * can predict why something was recommended — editing their want-list changes the
 * result in an obvious direction.
 *
 * Ties break on recency. Own listings are excluded: recommending someone the skill
 * they already published would be noise.
 */
export const getRecommendedListings = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const skip = (page - 1) * limit;

  const wanted = (req.user.skillsWanted ?? []).filter(Boolean);
  const notMine = { isActive: true, ownerId: { $ne: req.user._id } };

  /** Newest listings from other students — the shape used by both fallbacks. */
  const recent = async () => {
    const [listings, totalListings] = await Promise.all([
      SkillListing.find(notMine)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("ownerId", PUBLIC_POPULATE_FIELDS)
        .lean(),
      SkillListing.countDocuments(notMine),
    ]);
    return { listings: listings.map((l) => ({ ...l, matchScore: 0, matchedTags: [] })), totalListings };
  };

  // No want-list, no overlap to compute.
  if (wanted.length === 0) {
    const { listings, totalListings } = await recent();
    return res.status(200).json({
      success: true,
      page,
      limit,
      totalPages: Math.ceil(totalListings / limit),
      totalListings,
      basis: "recent",
      reason:
        "Add skills you want to learn on your profile and this becomes a ranked match instead of the newest listings.",
      skillsWanted: [],
      listings,
    });
  }

  const match = { ...notMine, tags: { $in: wanted } };

  const [listings, totalListings] = await Promise.all([
    SkillListing.aggregate([
      { $match: match },
      {
        $addFields: {
          matchScore: { $size: { $setIntersection: ["$tags", wanted] } },
          matchedTags: { $setIntersection: ["$tags", wanted] },
        },
      },
      // Score first, recency as the tie-break, then _id so paging is stable when
      // two listings were created in the same millisecond.
      { $sort: { matchScore: -1, createdAt: -1, _id: -1 } },
      { $skip: skip },
      { $limit: limit },
    ]),
    SkillListing.countDocuments(match),
  ]);

  // `aggregate` bypasses Mongoose's populate, so the owners are resolved after
  // the fact against the same public field list every other listing response uses.
  const withOwners = await SkillListing.populate(listings, {
    path: "ownerId",
    select: PUBLIC_POPULATE_FIELDS,
  });

  // They have a want-list, but nobody teaches any of it yet. Showing an empty page
  // would be accurate and useless — the §10 low-mentor-supply risk in miniature.
  if (totalListings === 0) {
    const fallback = await recent();
    return res.status(200).json({
      success: true,
      page,
      limit,
      totalPages: Math.ceil(fallback.totalListings / limit),
      totalListings: fallback.totalListings,
      basis: "recent",
      reason: "Nobody is offering what you want to learn yet — these are the newest listings.",
      skillsWanted: wanted,
      listings: fallback.listings,
    });
  }

  res.status(200).json({
    success: true,
    page,
    limit,
    totalPages: Math.ceil(totalListings / limit),
    totalListings,
    basis: "overlap",
    skillsWanted: wanted,
    listings: withOwners,
  });
});

/** GET /listings/:listingId */
export const getListing = asyncHandler(async (req, res) => {
  const listing = await SkillListing.findById(req.params.listingId)
    .populate("ownerId", PUBLIC_POPULATE_FIELDS)
    .lean();

  if (!listing || !listing.isActive) {
    throw new ApiError(404, "Listing not found");
  }

  res.status(200).json({ success: true, listing });
});

/**
 * Load a listing and assert the caller owns it.
 * Returns 404 for a missing listing and 403 for someone else's.
 */
const loadOwnedListing = async (listingId, userId) => {
  const listing = await SkillListing.findById(listingId);

  if (!listing || !listing.isActive) {
    throw new ApiError(404, "Listing not found");
  }
  if (String(listing.ownerId) !== String(userId)) {
    throw new ApiError(403, "You can only modify your own listings");
  }

  return listing;
};

/** PATCH /listings/:listingId — owner only. */
export const updateListing = asyncHandler(async (req, res) => {
  const listing = await loadOwnedListing(req.params.listingId, req.user._id);

  const { title, description, tags, mode } = req.body;
  if (title !== undefined) listing.title = title;
  if (description !== undefined) listing.description = description;
  if (tags !== undefined) listing.tags = tags;
  if (mode !== undefined) listing.mode = mode;

  await listing.save();

  const populated = await SkillListing.findById(listing._id)
    .populate("ownerId", PUBLIC_POPULATE_FIELDS)
    .lean();

  res.status(200).json({ success: true, message: "Listing updated", listing: populated });
});

/**
 * DELETE /listings/:listingId — owner only.
 *
 * Soft delete: sessions carry a `listingId`, and hard-deleting would strand
 * completed session records that the §6.1 metric still has to count.
 */
export const deleteListing = asyncHandler(async (req, res) => {
  const listing = await loadOwnedListing(req.params.listingId, req.user._id);

  listing.isActive = false;
  await listing.save();

  res.status(200).json({ success: true, message: "Listing removed" });
});
