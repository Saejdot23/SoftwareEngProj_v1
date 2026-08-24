import { z } from "zod";
import { objectId, paginationQuery } from "./common.validation.js";
import { TRANSACTION_TYPE } from "../models/PointsTransaction.js";

/**
 * An ISO date, or anything `Date` can parse.
 *
 * Rejected rather than silently coerced: `new Date("last tuesday")` is
 * `Invalid Date`, and a window silently falling back to all-time would make a
 * metric quietly answer a different question than the one asked.
 */
const isoDate = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(new Date(value).getTime()), {
    message: "Use an ISO date, e.g. 2026-09-12",
  });

export const metricsSchema = z.object({
  query: z
    .object({
      from: isoDate.optional(),
      to: isoDate.optional(),
    })
    .refine((query) => !query.from || !query.to || new Date(query.from) < new Date(query.to), {
      message: "`from` must be earlier than `to`",
    }),
});

export const auditSchema = z.object({
  query: z.object({
    ...paginationQuery,
    limit: z.coerce.number().int().min(1).max(200).default(50),
    userId: objectId("User ID").optional(),
    type: z.enum(Object.values(TRANSACTION_TYPE)).optional(),
    minPairSessions: z.coerce.number().int().min(2).max(100).default(4),
  }),
});

export const promoteSchema = z.object({
  body: z.object({
    email: z.string().trim().toLowerCase().email("Provide a valid email address"),
    key: z.string().min(1, "Bootstrap key is required"),
  }),
});
