import { Router } from "express";
import {
  createListing,
  getListings,
  getRecommendedListings,
  getListing,
  updateListing,
  deleteListing,
} from "../controllers/listing.controller.js";
import { authMiddleware } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  createListingSchema,
  getListingsSchema,
  getRecommendedSchema,
  listingIdSchema,
  updateListingSchema,
} from "../validations/listing.validation.js";

const router = Router();

router.use(authMiddleware);

router.post("/", validate(createListingSchema), createListing);
router.get("/", validate(getListingsSchema), getListings);

// Before /:listingId, or "recommended" is parsed as an object id and 400s.
router.get("/recommended", validate(getRecommendedSchema), getRecommendedListings);

router.get("/:listingId", validate(listingIdSchema), getListing);
router.patch("/:listingId", validate(updateListingSchema), updateListing);
router.delete("/:listingId", validate(listingIdSchema), deleteListing);

export default router;
