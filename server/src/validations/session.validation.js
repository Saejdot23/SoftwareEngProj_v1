import { z } from "zod";
import { objectId, paginationQuery } from "./common.validation.js";
import { SESSION_STATUS } from "../models/Session.js";

export const createSessionSchema = z.object({
  body: z
    .object({
      listingId: objectId("Listing ID").optional(),
      teacherId: objectId("Teacher ID").optional(),
      skill: z.string().trim().min(1).max(120, "Skill cannot exceed 120 characters").optional(),
      message: z.string().trim().max(1000, "Message cannot exceed 1000 characters").optional(),
    })
    .refine((body) => Boolean(body.listingId || body.teacherId), {
      message: "Provide either listingId or teacherId",
    })
    // Requesting off a profile has no listing to borrow a title from, so the
    // skill has to be named explicitly.
    .refine((body) => Boolean(body.listingId || body.skill), {
      message: "skill is required when requesting without a listing",
    }),
});

export const getSessionsSchema = z.object({
  query: z.object({
    ...paginationQuery,
    role: z.enum(["teacher", "learner", "all"]).default("all"),
    status: z.enum(Object.values(SESSION_STATUS)).optional(),
  }),
});

export const sessionIdSchema = z.object({
  params: z.object({
    sessionId: objectId("Session ID"),
  }),
});

/** 1–5 clarity rating on a completed session (P2-05). */
export const submitFeedbackSchema = z.object({
  params: z.object({
    sessionId: objectId("Session ID"),
  }),
  body: z.object({
    clarity: z.coerce
      .number({ required_error: "A clarity rating is required" })
      .int("Rate clarity as a whole number from 1 to 5")
      .min(1, "Clarity must be at least 1")
      .max(5, "Clarity cannot be more than 5"),
    comment: z.string().trim().max(1000, "Comment cannot exceed 1000 characters").optional(),
  }),
});
