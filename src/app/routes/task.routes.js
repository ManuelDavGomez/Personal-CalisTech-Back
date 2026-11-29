import { Router } from "express";
import {
  createTask,
  deleteTask,
  getExercises,
  getExerciseFilters,
  updateTask,
} from "../controllers/taskControllers.js";
import { isAdmin, verifyToken } from "../middlewares/authing.js";

const router = Router();

router.get("/skills", verifyToken, getExercises);
router.get("/filters", verifyToken, getExerciseFilters);

router.post("/skills", verifyToken, isAdmin, createTask);
router.put("/skills/:id", verifyToken, isAdmin, updateTask);
router.delete("/skills/:id", verifyToken, isAdmin, deleteTask);

export default router;
