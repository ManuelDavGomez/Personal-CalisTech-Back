import { Router } from "express";
import { getAdminUsers } from "../controllers/adminUsersController.js";
import { isAdmin, verifyToken } from "../middlewares/authing.js";

const router = Router();

router.get("/users", verifyToken, isAdmin, getAdminUsers);

export default router;
