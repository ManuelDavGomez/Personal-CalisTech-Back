import { randomUUID } from "node:crypto";
import { pool } from "../database/connection.js";

const isUuid = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );

const isValidWorkout = (workout) =>
  workout &&
  typeof workout.name === "string" &&
  workout.name.trim().length > 0 &&
  typeof workout.date === "string" &&
  Number.isFinite(Date.parse(workout.date)) &&
  Number.isInteger(workout.durationSeconds) &&
  workout.durationSeconds >= 0 &&
  ((workout.programId === undefined &&
    workout.programPhaseId === undefined) ||
    (isUuid(workout.programId) && isUuid(workout.programPhaseId))) &&
  Array.isArray(workout.exercises) &&
  workout.exercises.every(
    (exercise) =>
      typeof exercise === "object" &&
      exercise !== null &&
      typeof exercise.id === "string" &&
      typeof exercise.name === "string" &&
      typeof exercise.difficulty === "string" &&
      typeof exercise.image === "string" &&
      Array.isArray(exercise.sets) &&
      exercise.sets.every(
        (set) =>
          typeof set === "object" &&
          set !== null &&
          typeof set.reps === "number" &&
          Number.isFinite(set.reps) &&
          set.reps >= 0 &&
          typeof set.weight === "number" &&
          Number.isFinite(set.weight) &&
          set.weight >= 0 &&
          (set.durationSeconds === undefined ||
            (Number.isInteger(set.durationSeconds) &&
              set.durationSeconds > 0 &&
              set.durationSeconds <= 600)),
      ) &&
      (exercise.targetType === undefined ||
        exercise.targetType === "reps" ||
        exercise.targetType === "duration") &&
      (exercise.targetType !== "duration" ||
        exercise.sets.every(
          (set) =>
            Number.isInteger(set.durationSeconds) &&
            set.durationSeconds > 0 &&
            set.durationSeconds <= 600,
        )) &&
      (exercise.muscles === undefined ||
        (Array.isArray(exercise.muscles) &&
          exercise.muscles.every((muscle) => typeof muscle === "string"))) &&
      (exercise.setsCompleted === undefined ||
        (Number.isInteger(exercise.setsCompleted) && exercise.setsCompleted >= 0)),
  );

export const getWorkouts = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, date, duration_seconds, exercises,
              program_id, program_phase_id
       FROM workouts
       WHERE user_id = $1
       ORDER BY date DESC`,
      [req.user.id],
    );

    res.json(
      rows.map((row) => ({
        id: row.id,
        userId: String(req.user.id),
        name: row.name,
        date: row.date.toISOString(),
        durationSeconds: row.duration_seconds,
        exercises: row.exercises,
        ...(row.program_id ? { programId: row.program_id } : {}),
        ...(row.program_phase_id
          ? { programPhaseId: row.program_phase_id }
          : {}),
      })),
    );
  } catch (error) {
    console.error("Error al consultar entrenamientos:", error);
    res.status(500).json({ message: "No se pudieron cargar los entrenamientos" });
  }
};

export const createWorkout = async (req, res) => {
  const workout = req.body;

  if (!isValidWorkout(workout)) {
    return res.status(400).json({ message: "Los datos del entrenamiento no son válidos" });
  }

  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;

    if (workout.programId) {
      const { rows: enrollmentRows } = await client.query(
        `SELECT enrollment.user_id
         FROM training_program_enrollments enrollment
         WHERE enrollment.user_id = $1
           AND enrollment.program_id = $2
         FOR UPDATE OF enrollment`,
        [req.user.id, workout.programId],
      );
      if (enrollmentRows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(403).json({
          message: "Debes iniciar el programa publicado antes de guardar una sesión.",
        });
      }

      const { rows: phaseRows } = await client.query(
        `SELECT phase.id,
           EXISTS (
             SELECT 1
             FROM training_program_phase_completions completion
             WHERE completion.user_id = $1
               AND completion.phase_id = phase.id
           ) AS completed
         FROM training_program_phases phase
         WHERE phase.program_id = $2
         ORDER BY phase.position`,
        [req.user.id, workout.programId],
      );
      const unlockedPhase = phaseRows.find((phase) => !phase.completed);
      if (!unlockedPhase || unlockedPhase.id !== workout.programPhaseId) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          message: "Esa progresión todavía no está desbloqueada.",
        });
      }
    }

    const id = randomUUID();
    const { rows } = await client.query(
      `INSERT INTO workouts
         (id, user_id, name, date, duration_seconds, exercises, program_id, program_phase_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, name, date, duration_seconds, exercises,
                 program_id, program_phase_id`,
      [
        id,
        req.user.id,
        workout.name.trim(),
        workout.date,
        workout.durationSeconds,
        JSON.stringify(workout.exercises),
        workout.programId ?? null,
        workout.programPhaseId ?? null,
      ],
    );
    const row = rows[0];
    await client.query("COMMIT");

    res.status(201).json({
      id: row.id,
      userId: String(req.user.id),
      name: row.name,
      date: row.date.toISOString(),
      durationSeconds: row.duration_seconds,
      exercises: row.exercises,
      ...(row.program_id ? { programId: row.program_id } : {}),
      ...(row.program_phase_id
        ? { programPhaseId: row.program_phase_id }
        : {}),
    });
  } catch (error) {
    if (transactionStarted) await client.query("ROLLBACK");
    console.error("Error al guardar entrenamiento:", error);
    res.status(500).json({ message: "No se pudo guardar el entrenamiento" });
  } finally {
    client.release();
  }
};
