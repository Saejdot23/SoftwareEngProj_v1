import { Router } from "express";
import { register, login, refresh, logout } from "../controllers/auth.controller.js";
import { validate } from "../middleware/validate.middleware.js";
import { loginThrottle } from "../middleware/loginThrottle.middleware.js";
import { registerSchema, loginSchema, refreshSchema } from "../validations/auth.validation.js";

const router = Router();

router.post("/register", validate(registerSchema), register);

// Per-account throttle ahead of the controller (P3-05), so a locked account costs
// no bcrypt comparison — which also removes the CPU-exhaustion angle of a
// password-spray attack. Validation runs first so `email` is normalised.
router.post("/login", validate(loginSchema), loginThrottle, login);

router.post("/refresh", validate(refreshSchema), refresh);
router.post("/logout", logout);

export default router;
