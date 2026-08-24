import { z } from "zod";
import { skillTagArray } from "./common.validation.js";

/**
 * An email address, normalised at the edge.
 *
 * `.toLowerCase()` matters for more than tidiness (P3-05). The User schema
 * lowercases on save, so stored addresses are always lowercase — which meant a
 * login as `Alex@thapar.edu` looked up a row that could not exist and failed with
 * "invalid email or password". The same gap would have let a case-variant address
 * sidestep the per-account login throttle, since each spelling would have counted
 * as a different account.
 */
const email = (label = "Email") =>
  z
    .string({ required_error: `${label} is required` })
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address");

export const registerSchema = z.object({
  body: z.object({
    name: z.string({ required_error: "Name is required" }).trim().min(1, "Name cannot be empty"),
    email: email(),
    password: z.string({ required_error: "Password is required" }).min(6, "Password must be at least 6 characters"),
    university: z.string().trim().optional(),
    /** Proposal §9.1 field name (ADR-004). */
    branch: z.string().trim().optional(),
    /** @deprecated Legacy alias for `branch`, still accepted on input. */
    department: z.string().trim().optional(),
    year: z.number().int().min(1).max(5).optional(),
    skillsOffered: skillTagArray,
    skillsWanted: skillTagArray,
  }),
});

export const loginSchema = z.object({
  body: z.object({
    email: email(),
    password: z.string({ required_error: "Password is required" }).min(1, "Password is required"),
  }),
});

export const refreshSchema = z.object({
  body: z.object({
    refreshToken: z.string({ required_error: "Refresh token is required" }),
  }),
});
