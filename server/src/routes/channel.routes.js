import { Router } from "express";
import {
  getChannels,
  getChannel,
  getChannelMessages,
  createChannelMessage,
} from "../controllers/channel.controller.js";
import { createItemPost, getChannelItems } from "../controllers/item.controller.js";
import { authMiddleware } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  getChannelSchema,
  getMessagesSchema,
  createMessageSchema,
} from "../validations/channel.validation.js";
import { createItemSchema, getItemsSchema } from "../validations/item.validation.js";

const router = Router();

// Protect all channel routes
router.use(authMiddleware);

router.get("/", getChannels);
router.get("/:channelId", validate(getChannelSchema), getChannel);

// Chat
router.get("/:channelId/messages", validate(getMessagesSchema), getChannelMessages);
router.post("/:channelId/messages", validate(createMessageSchema), createChannelMessage);

// Item posts (lending / borrowing / lost / found)
router.get("/:channelId/items", validate(getItemsSchema), getChannelItems);
router.post("/:channelId/items", validate(createItemSchema), createItemPost);

export default router;
