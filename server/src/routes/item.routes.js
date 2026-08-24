import { Router } from "express";
import { resolveItemPost } from "../controllers/item.controller.js";
import { authMiddleware } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { itemIdSchema } from "../validations/item.validation.js";

const router = Router();

router.use(authMiddleware);

// Creating and listing item posts is channel-scoped and lives in
// channel.routes.js; resolution is addressed by item id.
router.patch("/:itemId/resolve", validate(itemIdSchema), resolveItemPost);

export default router;
