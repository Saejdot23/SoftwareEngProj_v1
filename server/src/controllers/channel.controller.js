import mongoose from "mongoose";
import Channel from "../models/Channel.js";
import Message from "../models/Message.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { emitNewMessage } from "../services/socket.service.js";
import { MESSAGE_SENDER_FIELDS as SENDER_FIELDS } from "../utils/profile.js";

/**
 * Fields attached to a message's sender — see `MESSAGE_SENDER_FIELDS` in
 * `utils/profile.js` for what changed in the P3-05 review and why `role` stayed.
 */

// Get all active channels (optimized with lean)
export const getChannels = asyncHandler(async (req, res) => {
  const channels = await Channel.find({ isActive: true }).lean();
  res.status(200).json({
    success: true,
    channels,
  });
});

// Get channel by ID (optimized with lean)
export const getChannel = asyncHandler(async (req, res) => {
  const { channelId } = req.params;

  const channel = await Channel.findById(channelId).lean();
  if (!channel || !channel.isActive) {
    throw new ApiError(404, "Channel not found");
  }

  res.status(200).json({
    success: true,
    channel,
  });
});

/**
 * GET /channels/:channelId/messages — cursor-paginated (P3-01).
 *
 * §7 names pagination as a scalability commitment, and offset paging is the wrong
 * shape for a chat log. `skip(n)` makes the server walk and discard n documents,
 * so the cost of a page grows with how far back it is: page 50 of a busy channel
 * is 1,500 documents read to return 30. Chat is also append-heavy, which breaks
 * offsets a second way — a message arriving between two requests shifts every
 * offset by one, so "load older" can repeat or skip a message.
 *
 * A cursor fixes both. `_id` is the sort key *and* the cursor, so
 * `{ channelId, _id: { $lt: cursor } }` sorted by `_id` descending is served
 * entirely from the `{ channelId: 1, _id: -1 }` index: constant work per page
 * regardless of depth, and a stable window even while messages arrive.
 *
 * `_id` rather than `createdAt` because ObjectIds are unique and monotonic per
 * process, so there are no ties to break. Two messages saved in the same
 * millisecond have a defined order; two identical `createdAt` values do not.
 *
 * Deliberately no `totalMessages`: `countDocuments` is O(collection) and would
 * reintroduce on every page exactly the cost cursoring removes. `hasMore` answers
 * the only question the UI actually asks.
 */
export const getChannelMessages = asyncHandler(async (req, res) => {
  const { channelId } = req.params;
  const { limit = 30, before } = req.query;

  const channel = await Channel.findById(channelId).select("_id isActive").lean();
  if (!channel || !channel.isActive) {
    throw new ApiError(404, "Channel not found");
  }

  const filter = { channelId };
  if (before) {
    filter._id = { $lt: new mongoose.Types.ObjectId(String(before)) };
  }

  // One extra row is the cheapest possible "is there more?" — no second query.
  const batch = await Message.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .populate("senderId", SENDER_FIELDS)
    .lean();

  const hasMore = batch.length > limit;
  const page = hasMore ? batch.slice(0, limit) : batch;

  // Newest-first from the index, reversed so the client renders oldest → newest.
  page.reverse();

  res.status(200).json({
    success: true,
    limit,
    /** Pass back as `before` to fetch the batch older than this one. */
    nextBefore: hasMore && page.length > 0 ? page[0]._id : null,
    hasMore,
    messages: page,
  });
});

// Send a message to a channel via HTTP POST (optimized retrieval with lean)
export const createChannelMessage = asyncHandler(async (req, res) => {
  const { channelId } = req.params;
  const { content } = req.body;

  const channel = await Channel.findById(channelId).lean();
  if (!channel || !channel.isActive) {
    throw new ApiError(404, "Channel not found");
  }

  let message = new Message({
    channelId,
    senderId: req.user._id,
    content,
  });

  await message.save();

  // Populate sender info, return as plain object
  const populatedMessage = await Message.findById(message._id)
    .populate("senderId", SENDER_FIELDS)
    .lean();

  // Broadcast to Socket.IO room if initialized
  emitNewMessage(channelId, populatedMessage);

  res.status(201).json({
    success: true,
    message: populatedMessage,
  });
});
