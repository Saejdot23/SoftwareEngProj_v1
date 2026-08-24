import { z } from "zod";

/** 24-char hex — a Mongo ObjectId. */
export const objectId = (label = "id") =>
  z.string().regex(/^[0-9a-fA-F]{24}$/, `Invalid ${label} format`);

/**
 * Shared pagination query. Coerced from strings because query params arrive as
 * text, and capped so a single request can't ask for the whole collection.
 */
export const paginationQuery = {
  page: z.coerce.number().int().min(1, "page must be at least 1").default(1),
  limit: z.coerce.number().int().min(1).max(100, "limit cannot exceed 100").default(20),
};

/**
 * A skill tag. Lowercased here as well as in the schema so equality matching in
 * P2-01 sees the same normalisation on both sides of the join.
 */
export const skillTagArray = z
  .array(z.string().trim().toLowerCase().min(1, "A tag cannot be empty").max(40, "Tag too long"))
  .max(20, "No more than 20 tags")
  .optional();
