import { z } from "zod";
import { objectId, paginationQuery } from "./common.validation.js";
import { ITEM_STATUS } from "../models/ItemPost.js";

export const createItemSchema = z.object({
  params: z.object({
    channelId: objectId("Channel ID"),
  }),
  body: z.object({
    title: z
      .string({ required_error: "Title is required" })
      .trim()
      .min(3, "Title must be at least 3 characters")
      .max(120, "Title cannot exceed 120 characters"),
    description: z.string().trim().max(2000, "Description cannot exceed 2000 characters").optional(),
  }),
});

export const getItemsSchema = z.object({
  params: z.object({
    channelId: objectId("Channel ID"),
  }),
  query: z.object({
    ...paginationQuery,
    status: z.enum(Object.values(ITEM_STATUS)).optional(),
  }),
});

export const itemIdSchema = z.object({
  params: z.object({
    itemId: objectId("Item ID"),
  }),
});
