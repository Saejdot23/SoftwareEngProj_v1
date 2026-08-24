import { z } from "zod";
import { objectId } from "./common.validation.js";

export const getChannelSchema = z.object({
  params: z.object({
    channelId: objectId("Channel ID"),
  }),
});

export const getMessagesSchema = z.object({
  params: z.object({
    channelId: objectId("Channel ID"),
  }),
  query: z.object({
    limit: z.coerce.number().int().min(1).max(100, "limit cannot exceed 100").default(30),
    /**
     * Cursor: the `nextBefore` from a previous response (P3-01). Absent means
     * "the newest batch". An object id rather than a timestamp, because ids are
     * unique and so cannot tie.
     */
    before: objectId("cursor").optional(),
  }),
});

export const createMessageSchema = z.object({
  params: z.object({
    channelId: objectId("Channel ID"),
  }),
  body: z.object({
    content: z
      .string({ required_error: "Message content is required" })
      .trim()
      .min(1, "Message content cannot be empty")
      .max(2000, "Message cannot exceed 2000 characters"),
    attachments: z.array(z.string()).optional(),
  }),
});
