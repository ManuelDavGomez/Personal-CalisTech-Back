import { randomUUID } from "node:crypto";
import { pool } from "../database/connection.js";

const isRoutineExercise = (exercise) =>
  exercise &&
  typeof exercise === "object" &&
  typeof exercise.id === "string" &&
  /^[1-9]\d*$/.test(exercise.id) &&
  Number.isSafeInteger(Number(exercise.id)) &&
  Number.isInteger(exercise.sets) &&
  exercise.sets >= 1 &&
  exercise.sets <= 20 &&
  Number.isInteger(exercise.reps) &&
  exercise.reps >= 1 &&
  exercise.reps <= 100 &&
  (exercise.targetType === undefined ||
    exercise.targetType === "reps" ||
    exercise.targetType === "duration") &&
  (exercise.targetType !== "duration" ||
    (Number.isInteger(exercise.durationSeconds) &&
      exercise.durationSeconds >= 1 &&
      exercise.durationSeconds <= 600));

const isValidRoutine = (routine) =>
  routine &&
  typeof routine.name === "string" &&
  routine.name.trim().length > 0 &&
  routine.name.trim().length <= 100 &&
  ["Principiante", "Intermedio", "Avanzado"].includes(routine.difficulty) &&
  Array.isArray(routine.exercises) &&
  routine.exercises.length > 0 &&
  routine.exercises.every(isRoutineExercise) &&
  new Set(routine.exercises.map((exercise) => exercise.id)).size ===
    routine.exercises.length;

const isUuid = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );

const routineSelect = `
  SELECT r.id, r.name, r.difficulty,
         COALESCE(
           json_agg(
             json_build_object(
               'id', s.id::text,
               'name', s.nombre,
               'difficulty', s.dificultad,
               'image', COALESCE(s.url_img, ''),
               'muscles', COALESCE(s.musculos, '[]'::jsonb),
               'sets', re.sets,
               'reps', re.reps,
               'targetType', re.target_type,
               'durationSeconds', re.duration_seconds
             ) ORDER BY re.position
           ) FILTER (WHERE re.position IS NOT NULL),
           '[]'::json
         ) AS exercises
  FROM workout_routines r
  LEFT JOIN workout_routine_exercises re ON re.routine_id = r.id
  LEFT JOIN skills s ON s.id = re.exercise_id
`;

const getRoutineById = async (client, id) => {
  const { rows } = await client.query(
    `${routineSelect} WHERE r.id = $1 GROUP BY r.id`,
    [id],
  );
  return rows[0] || null;
};

const validateExerciseReferences = async (client, exercises) => {
  const ids = exercises.map((exercise) => Number(exercise.id));
  const { rows } = await client.query(
    "SELECT id FROM skills WHERE id = ANY($1::integer[])",
    [ids],
  );
  return rows.length === ids.length;
};

const writeRoutineExercises = async (client, routineId, exercises) => {
  await client.query(
    "DELETE FROM workout_routine_exercises WHERE routine_id = $1",
    [routineId],
  );

  for (const [position, exercise] of exercises.entries()) {
    await client.query(
      `INSERT INTO workout_routine_exercises
         (routine_id, exercise_id, position, sets, reps, target_type, duration_seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        routineId,
        Number(exercise.id),
        position,
        exercise.sets,
        exercise.reps,
        exercise.targetType || "reps",
        exercise.targetType === "duration" ? exercise.durationSeconds : null,
      ],
    );
  }
};

const toRoutine = (row) => ({
  id: row.id,
  name: row.name,
  difficulty: row.difficulty,
  exercises: row.exercises,
});

export const getRoutines = async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `${routineSelect} GROUP BY r.id ORDER BY r.created_at DESC`,
    );
    res.json(rows.map(toRoutine));
  } catch (error) {
    console.error("Error al consultar rutinas:", error);
    res.status(500).json({ message: "No se pudieron cargar las rutinas" });
  }
};

export const createRoutine = async (req, res) => {
  const routine = req.body;
  if (!isValidRoutine(routine)) {
    return res.status(400).json({ message: "Los datos de la rutina no son válidos" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const hasExercises = await validateExerciseReferences(
      client,
      routine.exercises,
    );
    if (!hasExercises) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Uno o más ejercicios ya no existen en la biblioteca.",
      });
    }

    const id = randomUUID();
    await client.query(
      `INSERT INTO workout_routines (id, name, difficulty)
       VALUES ($1, $2, $3)`,
      [id, routine.name.trim(), routine.difficulty],
    );
    await writeRoutineExercises(client, id, routine.exercises);
    const row = await getRoutineById(client, id);
    await client.query("COMMIT");
    res.status(201).json(toRoutine(row));
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error al crear rutina:", error);
    res.status(500).json({ message: "No se pudo crear la rutina" });
  } finally {
    client.release();
  }
};

export const updateRoutine = async (req, res) => {
  const routine = req.body;
  if (!isUuid(req.params.id)) {
    return res.status(400).json({ message: "El identificador de rutina no es válido" });
  }
  if (!isValidRoutine(routine)) {
    return res.status(400).json({ message: "Los datos de la rutina no son válidos" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const hasExercises = await validateExerciseReferences(
      client,
      routine.exercises,
    );
    if (!hasExercises) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Uno o más ejercicios ya no existen en la biblioteca.",
      });
    }

    const result = await client.query(
      `UPDATE workout_routines
       SET name = $2, difficulty = $3, updated_at = NOW()
       WHERE id = $1`,
      [req.params.id, routine.name.trim(), routine.difficulty],
    );
    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "No se encontró la rutina" });
    }

    await writeRoutineExercises(client, req.params.id, routine.exercises);
    const row = await getRoutineById(client, req.params.id);
    await client.query("COMMIT");
    res.json(toRoutine(row));
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error al actualizar rutina:", error);
    res.status(500).json({ message: "No se pudo actualizar la rutina" });
  } finally {
    client.release();
  }
};

export const deleteRoutine = async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(400).json({ message: "El identificador de rutina no es válido" });
  }

  try {
    const result = await pool.query(
      "DELETE FROM workout_routines WHERE id = $1",
      [req.params.id],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ message: "No se encontró la rutina" });
    }
    res.status(204).end();
  } catch (error) {
    if (error.code === "23503" && error.constraint === "training_program_phases_routine_id_fkey") {
      return res.status(409).json({
        message: "No se puede eliminar esta rutina porque está vinculada a un programa.",
      });
    }
    console.error("Error al eliminar rutina:", error);
    res.status(500).json({ message: "No se pudo eliminar la rutina" });
  }
};
