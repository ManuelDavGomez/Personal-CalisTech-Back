import { Router } from "express";
import {
  createProgram,
  completeProgramPhase,
  deleteProgram,
  enrollProgram,
  getPrograms,
  leaveProgram,
  resetProgram,
  updateProgram,
} from "../controllers/programController.js";
import { isAdmin, verifyToken } from "../middlewares/authing.js";

const router = Router();

router.get("/", verifyToken, getPrograms);
router.post("/", verifyToken, isAdmin, createProgram);
router.put("/:id", verifyToken, isAdmin, updateProgram);
router.delete("/:id", verifyToken, isAdmin, deleteProgram);
router.post("/:id/enroll", verifyToken, enrollProgram);
router.post("/:id/phases/:phaseId/complete", verifyToken, completeProgramPhase);
router.post("/:id/reset", verifyToken, resetProgram);
router.delete("/:id/enrollment", verifyToken, leaveProgram);

export default router;
