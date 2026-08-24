import { z } from "zod";
import { objectId, paginationQuery } from "./common.validation.js";

export const getNotificationsSchema = z.object({
  query: z.object({
    ...paginationQuery,
    /** `unread=true` scopes to the badge's contents. */
    unread: z.enum(["true", "false"]).optional(),
  }),
});

export const notificationIdSchema = z.object({
  params: z.object({
    notificationId: objectId("Notification ID"),
  }),
});
