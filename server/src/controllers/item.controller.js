import Channel from "../models/Channel.js";
import ItemPost, { ITEM_STATUS } from "../models/ItemPost.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { PUBLIC_POPULATE_FIELDS } from "../utils/profile.js";

/**
 * POST /channels/:channelId/items
 *
 * `kind` is taken from the channel, never from the request body, so a post can't
 * be filed under a category its channel doesn't collect — which is what keeps
 * the §6.2 per-type resolution rate trustworthy.
 */
export const createItemPost = asyncHandler(async (req, res) => {
  const { channelId } = req.params;
  const { title, description } = req.body;

  const channel = await Channel.findById(channelId).lean();
  if (!channel || !channel.isActive) {
    throw new ApiError(404, "Channel not found");
  }
  if (!channel.itemKind) {
    throw new ApiError(
      400,
      `#${channel.slug} is a discussion channel and does not take item posts`
    );
  }

  const post = await ItemPost.create({
    channelId,
    authorId: req.user._id,
    kind: channel.itemKind,
    title,
    description,
  });

  const populated = await ItemPost.findById(post._id)
    .populate("authorId", PUBLIC_POPULATE_FIELDS)
    .lean();

  res.status(201).json({ success: true, item: populated });
});

/** GET /channels/:channelId/items — paginated, filterable by status. */
export const getChannelItems = asyncHandler(async (req, res) => {
  const { channelId } = req.params;
  const { status, page = 1, limit = 20 } = req.query;
  const skip = (page - 1) * limit;

  const channel = await Channel.findById(channelId).lean();
  if (!channel || !channel.isActive) {
    throw new ApiError(404, "Channel not found");
  }

  const filter = { channelId };
  if (status) {
    filter.status = status;
  }

  const [items, totalItems, openCount, resolvedCount] = await Promise.all([
    ItemPost.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("authorId", PUBLIC_POPULATE_FIELDS)
      .populate("resolvedBy", PUBLIC_POPULATE_FIELDS)
      .lean(),
    ItemPost.countDocuments(filter),
    ItemPost.countDocuments({ channelId, status: ITEM_STATUS.OPEN }),
    ItemPost.countDocuments({ channelId, status: ITEM_STATUS.RESOLVED }),
  ]);

  res.status(200).json({
    success: true,
    page,
    limit,
    totalPages: Math.ceil(totalItems / limit),
    totalItems,
    // The §6.2 numerator and denominator for this channel, surfaced directly.
    openCount,
    resolvedCount,
    items,
  });
});

/**
 * PATCH /items/:itemId/resolve
 *
 * One-way, per docs/STATES.md §2. Author or admin only. The transition is
 * matched on `status: OPEN` so two people clicking at once produce one
 * resolution with one `resolvedBy`.
 */
export const resolveItemPost = asyncHandler(async (req, res) => {
  const { itemId } = req.params;

  const post = await ItemPost.findById(itemId);
  if (!post) {
    throw new ApiError(404, "Item post not found");
  }

  const isAuthor = String(post.authorId) === String(req.user._id);
  const isAdmin = req.user.role === "ADMIN";
  if (!isAuthor && !isAdmin) {
    throw new ApiError(403, "Only the author or an admin can resolve this post");
  }

  const updated = await ItemPost.findOneAndUpdate(
    { _id: itemId, status: ITEM_STATUS.OPEN },
    {
      $set: {
        status: ITEM_STATUS.RESOLVED,
        resolvedAt: new Date(),
        resolvedBy: req.user._id,
      },
    },
    { new: true }
  );

  if (!updated) {
    throw new ApiError(400, "This post is already resolved");
  }

  const populated = await ItemPost.findById(itemId)
    .populate("authorId", PUBLIC_POPULATE_FIELDS)
    .populate("resolvedBy", PUBLIC_POPULATE_FIELDS)
    .lean();

  res.status(200).json({ success: true, message: "Marked resolved", item: populated });
});
