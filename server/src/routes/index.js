import { Router } from "express";
import authRoutes from "./auth.routes.js";
import channelRoutes from "./channel.routes.js";
import userRoutes from "./user.routes.js";
import adminRoutes from "./admin.routes.js";
import listingRoutes from "./listing.routes.js";
import sessionRoutes from "./session.routes.js";
import itemRoutes from "./item.routes.js";
import configRoutes from "./config.routes.js";
import leaderboardRoutes from "./leaderboard.routes.js";
import notificationRoutes from "./notification.routes.js";

const router = Router();

router.use("/auth", authRoutes);
router.use("/channels", channelRoutes);
router.use("/users", userRoutes);
router.use("/admin", adminRoutes);
router.use("/listings", listingRoutes);
router.use("/sessions", sessionRoutes);
router.use("/items", itemRoutes);
router.use("/config", configRoutes);
router.use("/leaderboard", leaderboardRoutes);
router.use("/notifications", notificationRoutes);

export default router;
