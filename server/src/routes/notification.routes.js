import { Router } from "express";
import {
  getMyNotifications,
  markRead,
  markAllRead,
} from "../controllers/notification.controller.js";
import { authMiddleware } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  getNotificationsSchema,
  notificationIdSchema,
} from "../validations/notification.validation.js";

const router = Router();

router.use(authMiddleware);

router.get("/", validate(getNotificationsSchema), getMyNotifications);

// Before /:notificationId, or "read-all" is parsed as an object id.
router.post("/read-all", markAllRead);

router.patch("/:notificationId/read", validate(notificationIdSchema), markRead);

export default router;
