import { z } from "zod";
import { objectId, paginationQuery, skillTagArray } from "./common.validation.js";

const modeEnum = z.enum(["ONLINE", "IN_PERSON", "EITHER"]);

export const createListingSchema = z.object({
  body: z.object({
    title: z
      .string({ required_error: "Title is required" })
      .trim()
      .min(3, "Title must be at least 3 characters")
      .max(120, "Title cannot exceed 120 characters"),
    description: z.string().trim().max(2000, "Description cannot exceed 2000 characters").optional(),
    tags: skillTagArray,
    mode: modeEnum.optional(),
  }),
});

export const getListingsSchema = z.object({
  query: z.object({
    ...paginationQuery,
    /** One tag, or a comma-separated set matched as "any of" (P2-06). */
    tag: z.string().trim().toLowerCase().max(200).optional(),
    q: z.string().trim().max(120).optional(),
    mine: z.enum(["true", "false"]).optional(),
    mode: modeEnum.optional(),
    /** `relevance` only means anything alongside `q`; it degrades to recency without one. */
    sort: z.enum(["recent", "relevance"]).default("recent"),
  }),
});

/** P2-01 takes no filters — the ranking *is* the query. */
export const getRecommendedSchema = z.object({
  query: z.object({ ...paginationQuery }),
});

export const listingIdSchema = z.object({
  params: z.object({
    listingId: objectId("Listing ID"),
  }),
});

export const updateListingSchema = z.object({
  params: z.object({
    listingId: objectId("Listing ID"),
  }),
  body: z
    .object({
      title: z.string().trim().min(3).max(120).optional(),
      description: z.string().trim().max(2000).optional(),
      tags: skillTagArray,
      mode: modeEnum.optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: "Supply at least one field to update",
    }),
});
