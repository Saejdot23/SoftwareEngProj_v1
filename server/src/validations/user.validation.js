import { z } from "zod";
import { objectId, paginationQuery, skillTagArray } from "./common.validation.js";
import { HANDLE_PATTERN } from "../utils/handle.js";

/**
 * Public share handle (ADR-007). The same shape the User schema validates — kept
 * here too so a bad value is a 400 with a readable message rather than a 500 from
 * a schema validator.
 */
const handle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    HANDLE_PATTERN,
    "A handle is 3–30 characters: lowercase letters, numbers and hyphens, starting with a letter or number"
  );

export const updateMeSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(1, "Name cannot be empty").max(80).optional(),
      handle: handle.optional(),
      avatar: z.string().trim().max(500).optional(),
      university: z.string().trim().max(120).optional(),
      branch: z.string().trim().max(120).optional(),
      year: z.coerce.number().int().min(1).max(5).optional(),
      skillsOffered: skillTagArray,
      skillsWanted: skillTagArray,
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: "Supply at least one field to update",
    }),
});

export const pointsHistorySchema = z.object({
  query: z.object({
    ...paginationQuery,
    limit: z.coerce.number().int().min(1).max(100).default(30),
  }),
});

export const userIdSchema = z.object({
  params: z.object({
    userId: objectId("User ID"),
  }),
});

/**
 * The public summary accepts either an object id or a handle, so this cannot be
 * the strict ObjectId check. Bounded and character-restricted instead — the
 * controller decides which of the two it is.
 */
export const userSummarySchema = z.object({
  params: z.object({
    idOrHandle: z
      .string()
      .trim()
      .min(3, "Not a valid profile address")
      .max(64, "Not a valid profile address")
      .regex(/^[A-Za-z0-9-]+$/, "Not a valid profile address"),
  }),
});

export const mentorFeedbackSchema = z.object({
  params: z.object({
    userId: objectId("User ID"),
  }),
  query: z.object({ ...paginationQuery }),
});
