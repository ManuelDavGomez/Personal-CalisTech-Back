import { Router } from "express";
import {
  createRoutine,
  deleteRoutine,
  getRoutines,
  updateRoutine,
} from "../controllers/routineController.js";
import { isAdmin, verifyToken } from "../middlewares/authing.js";

const router = Router();

router.get("/", verifyToken, getRoutines);
router.post("/", verifyToken, isAdmin, createRoutine);
router.put("/:id", verifyToken, isAdmin, updateRoutine);
router.delete("/:id", verifyToken, isAdmin, deleteRoutine);

export default router;
