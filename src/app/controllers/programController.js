import { randomUUID } from "node:crypto";
import { pool } from "../database/connection.js";

const isUuid = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );

const isPhaseExercise = (exercise) =>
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
  (exercise.targetType === "reps" || exercise.targetType === "duration") &&
  (exercise.targetType !== "duration" ||
    (Number.isInteger(exercise.durationSeconds) &&
      exercise.durationSeconds >= 1 &&
      exercise.durationSeconds <= 600));

const isValidPhase = (phase) =>
  phase &&
  typeof phase === "object" &&
  (phase.id === undefined || isUuid(phase.id)) &&
  typeof phase.title === "string" &&
  phase.title.trim().length > 0 &&
  phase.title.trim().length <= 100 &&
  Number.isInteger(phase.weeks) &&
  phase.weeks >= 1 &&
  phase.weeks <= 52 &&
  typeof phase.description === "string" &&
  phase.description.length <= 2000 &&
  typeof phase.goal === "string" &&
  phase.goal.trim().length > 0 &&
  phase.goal.trim().length <= 500 &&
  Array.isArray(phase.exercises) &&
  phase.exercises.length > 0 &&
  phase.exercises.length <= 40 &&
  phase.exercises.every(isPhaseExercise) &&
  new Set(phase.exercises.map((exercise) => exercise.id)).size ===
    phase.exercises.length;

const isValidProgram = (program) =>
  program &&
  typeof program === "object" &&
  typeof program.name === "string" &&
  program.name.trim().length > 0 &&
  program.name.trim().length <= 120 &&
  typeof program.targetSkill === "string" &&
  program.targetSkill.trim().length > 0 &&
  program.targetSkill.trim().length <= 120 &&
  typeof program.description === "string" &&
  program.description.trim().length > 0 &&
  program.description.length <= 5000 &&
  ["Principiante", "Intermedio", "Avanzado"].includes(program.difficulty) &&
  typeof program.coverImageUrl === "string" &&
  program.coverImageUrl.length <= 2000 &&
  typeof program.isPublished === "boolean" &&
  Array.isArray(program.phases) &&
  program.phases.length > 0 &&
  program.phases.length <= 20 &&
  program.phases.every(isValidPhase) &&
  new Set(program.phases.filter((phase) => phase.id).map((phase) => phase.id))
    .size === program.phases.filter((phase) => phase.id).length;

const programSelect = `
  SELECT p.id, p.name, p.target_skill, p.description, p.difficulty,
         p.cover_image_url, p.is_published, p.created_at,
         enrollment.started_at,
         COALESCE(
           json_agg(
             json_build_object(
               'id', phase.id,
               'position', phase.position,
               'title', phase.title,
               'weeks', phase.weeks,
               'description', phase.description,
               'goal', phase.goal,
               'completed', EXISTS (
                 SELECT 1
                 FROM training_program_phase_completions completion
                 WHERE completion.user_id = $1
                   AND completion.program_id = p.id
                   AND completion.phase_id = phase.id
               ),
               'exercises', COALESCE((
                 SELECT json_agg(
                   json_strip_nulls(json_build_object(
                     'id', skill.id::text,
                     'name', skill.nombre,
                     'difficulty', skill.dificultad,
                     'image', COALESCE(skill.url_img, ''),
                     'muscles', COALESCE(skill.musculos, '[]'::jsonb),
                     'sets', phase_exercise.sets,
                     'reps', phase_exercise.reps,
                     'targetType', phase_exercise.target_type,
                     'durationSeconds', phase_exercise.duration_seconds
                   )) ORDER BY phase_exercise.position
                 )
                 FROM training_program_phase_exercises phase_exercise
                 JOIN skills skill ON skill.id = phase_exercise.exercise_id
                 WHERE phase_exercise.phase_id = phase.id
               ), '[]'::json)
             ) ORDER BY phase.position
           ) FILTER (WHERE phase.id IS NOT NULL),
           '[]'::json
         ) AS phases
  FROM training_programs p
  LEFT JOIN training_program_phases phase ON phase.program_id = p.id
  LEFT JOIN training_program_enrollments enrollment
    ON enrollment.program_id = p.id AND enrollment.user_id = $1
`;

const toProgram = (row) => {
  const phases = row.phases.map((phase) => ({
    ...phase,
    position: Number(phase.position),
    weeks: Number(phase.weeks),
    completed: Boolean(phase.completed),
    exercises: phase.exercises.map((exercise) => ({
      ...exercise,
      sets: Number(exercise.sets),
      reps: Number(exercise.reps),
      ...(exercise.durationSeconds === undefined
        ? {}
        : { durationSeconds: Number(exercise.durationSeconds) }),
    })),
  }));
  return {
    id: row.id,
    name: row.name,
    targetSkill: row.target_skill,
    description: row.description,
    difficulty: row.difficulty,
    coverImageUrl: row.cover_image_url,
    isPublished: row.is_published,
    weeks: phases.reduce((total, phase) => total + phase.weeks, 0),
    phases,
    startedAt: row.started_at?.toISOString() ?? null,
  };
};

const getProgramById = async (client, id, userId) => {
  const { rows } = await client.query(
    `${programSelect}
     WHERE p.id = $2
     GROUP BY p.id, enrollment.started_at`,
    [userId, id],
  );
  return rows[0] ? toProgram(rows[0]) : null;
};

const validateExerciseReferences = async (client, phases) => {
  const ids = [...new Set(phases.flatMap((phase) => phase.exercises.map(
    (exercise) => Number(exercise.id),
  )))];
  const { rows } = await client.query(
    "SELECT id FROM skills WHERE id = ANY($1::integer[])",
    [ids],
  );
  return rows.length === ids.length;
};

const writePhaseExercises = async (client, phaseId, exercises) => {
  await client.query(
    "DELETE FROM training_program_phase_exercises WHERE phase_id = $1",
    [phaseId],
  );
  for (const [position, exercise] of exercises.entries()) {
    await client.query(
      `INSERT INTO training_program_phase_exercises
         (phase_id, exercise_id, position, sets, reps, target_type, duration_seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        phaseId,
        Number(exercise.id),
        position,
        exercise.sets,
        exercise.reps,
        exercise.targetType,
        exercise.targetType === "duration" ? exercise.durationSeconds : null,
      ],
    );
  }
};

export const getPrograms = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `${programSelect}
       WHERE p.is_published = TRUE
          OR EXISTS (
            SELECT 1
            FROM training_program_enrollments active_enrollment
            WHERE active_enrollment.user_id = $1
              AND active_enrollment.program_id = p.id
          )
          OR LOWER(COALESCE($2, '')) = 'admin'
       GROUP BY p.id, enrollment.started_at
       ORDER BY p.created_at DESC`,
      [req.user.id, req.user.role],
    );
    res.json(rows.map(toProgram));
  } catch (error) {
    console.error("Error al consultar programas:", error);
    res.status(500).json({ message: "No se pudieron cargar los programas" });
  }
};

export const createProgram = async (req, res) => {
  const program = req.body;
  if (!isValidProgram(program)) {
    return res.status(400).json({ message: "Los datos del programa no son válidos" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (!(await validateExerciseReferences(client, program.phases))) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Uno o más ejercicios seleccionados ya no existen.",
      });
    }

    const id = randomUUID();
    await client.query(
      `INSERT INTO training_programs
         (id, name, target_skill, description, difficulty, cover_image_url, is_published)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        program.name.trim(),
        program.targetSkill.trim(),
        program.description.trim(),
        program.difficulty,
        program.coverImageUrl.trim(),
        program.isPublished,
      ],
    );
    for (const [position, phase] of program.phases.entries()) {
      const phaseId = randomUUID();
      await client.query(
        `INSERT INTO training_program_phases
           (id, program_id, position, title, weeks, description, goal, routine_id, required_sessions)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, 1)`,
        [
          phaseId,
          id,
          position,
          phase.title.trim(),
          phase.weeks,
          phase.description.trim(),
          phase.goal.trim(),
        ],
      );
      await writePhaseExercises(client, phaseId, phase.exercises);
    }

    const createdProgram = await getProgramById(client, id, req.user.id);
    await client.query("COMMIT");
    res.status(201).json(createdProgram);
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error al crear programa:", error);
    res.status(500).json({ message: "No se pudo crear el programa" });
  } finally {
    client.release();
  }
};

export const updateProgram = async (req, res) => {
  const program = req.body;
  if (!isUuid(req.params.id)) {
    return res.status(400).json({ message: "El identificador del programa no es válido" });
  }
  if (!isValidProgram(program)) {
    return res.status(400).json({ message: "Los datos del programa no son válidos" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (!(await validateExerciseReferences(client, program.phases))) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Uno o más ejercicios seleccionados ya no existen.",
      });
    }

    const result = await client.query(
      `UPDATE training_programs
       SET name = $2, target_skill = $3, description = $4, difficulty = $5,
           cover_image_url = $6, is_published = $7, updated_at = NOW()
       WHERE id = $1`,
      [
        req.params.id,
        program.name.trim(),
        program.targetSkill.trim(),
        program.description.trim(),
        program.difficulty,
        program.coverImageUrl.trim(),
        program.isPublished,
      ],
    );
    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "No se encontró el programa" });
    }

    const { rows: existingPhases } = await client.query(
      `SELECT phase.id, phase.goal,
              COALESCE(json_agg(json_build_object(
                'id', phase_exercise.exercise_id::text,
                'sets', phase_exercise.sets,
                'reps', phase_exercise.reps,
                'targetType', phase_exercise.target_type,
                'durationSeconds', phase_exercise.duration_seconds
              ) ORDER BY phase_exercise.position)
              FILTER (WHERE phase_exercise.exercise_id IS NOT NULL), '[]'::json)
              AS exercises
       FROM training_program_phases phase
       LEFT JOIN training_program_phase_exercises phase_exercise
         ON phase_exercise.phase_id = phase.id
       WHERE phase.program_id = $1
       GROUP BY phase.id`,
      [req.params.id],
    );
    const existingPhasesById = new Map(
      existingPhases.map((phase) => [phase.id, phase]),
    );
    await client.query(
      "UPDATE training_program_phases SET position = position + 1000 WHERE program_id = $1",
      [req.params.id],
    );
    const retainedPhaseIds = [];
    for (const [position, phase] of program.phases.entries()) {
      if (phase.id && !existingPhasesById.has(phase.id)) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          message: "Una fase pertenece a otro programa o ya no existe.",
        });
      }

      const phaseId = phase.id || randomUUID();
      retainedPhaseIds.push(phaseId);
      if (phase.id) {
        const existingPhase = existingPhasesById.get(phase.id);
        const previousExercises = existingPhase.exercises.map((exercise) => ({
          id: exercise.id,
          sets: Number(exercise.sets),
          reps: Number(exercise.reps),
          targetType: exercise.targetType,
          ...(exercise.durationSeconds === null
            ? {}
            : { durationSeconds: Number(exercise.durationSeconds) }),
        }));
        const nextExercises = phase.exercises.map(
          ({ id, sets, reps, targetType, durationSeconds }) => ({
            id,
            sets,
            reps,
            targetType,
            ...(targetType === "duration" ? { durationSeconds } : {}),
          }),
        );
        if (
          existingPhase.goal !== phase.goal.trim() ||
          JSON.stringify(previousExercises) !== JSON.stringify(nextExercises)
        ) {
          await client.query(
            "DELETE FROM training_program_phase_completions WHERE phase_id = $1",
            [phase.id],
          );
        }

        await client.query(
          `UPDATE training_program_phases
           SET position = $3, title = $4, weeks = $5, description = $6,
               goal = $7, routine_id = NULL
           WHERE id = $1 AND program_id = $2`,
          [
            phase.id,
            req.params.id,
            position,
            phase.title.trim(),
            phase.weeks,
            phase.description.trim(),
            phase.goal.trim(),
          ],
        );
      } else {
        await client.query(
          `INSERT INTO training_program_phases
             (id, program_id, position, title, weeks, description, goal, routine_id, required_sessions)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, 1)`,
          [
            phaseId,
            req.params.id,
            position,
            phase.title.trim(),
            phase.weeks,
            phase.description.trim(),
            phase.goal.trim(),
          ],
        );
      }
      await writePhaseExercises(client, phaseId, phase.exercises);
    }

    await client.query(
      `DELETE FROM training_program_phases
       WHERE program_id = $1 AND NOT (id = ANY($2::uuid[]))`,
      [req.params.id, retainedPhaseIds],
    );
    const updatedProgram = await getProgramById(
      client,
      req.params.id,
      req.user.id,
    );
    await client.query("COMMIT");
    res.json(updatedProgram);
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error al actualizar programa:", error);
    res.status(500).json({ message: "No se pudo actualizar el programa" });
  } finally {
    client.release();
  }
};

export const deleteProgram = async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(400).json({ message: "El identificador del programa no es válido" });
  }

  try {
    const result = await pool.query(
      "DELETE FROM training_programs WHERE id = $1",
      [req.params.id],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ message: "No se encontró el programa" });
    }
    res.status(204).end();
  } catch (error) {
    console.error("Error al eliminar programa:", error);
    res.status(500).json({ message: "No se pudo eliminar el programa" });
  }
};

export const enrollProgram = async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(400).json({ message: "El identificador del programa no es válido" });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO training_program_enrollments (user_id, program_id)
       SELECT $1, id FROM training_programs
       WHERE id = $2 AND (
         is_published = TRUE OR EXISTS (
           SELECT 1
           FROM training_program_enrollments active_enrollment
           WHERE active_enrollment.user_id = $1
             AND active_enrollment.program_id = training_programs.id
         )
       )
       ON CONFLICT (user_id, program_id) DO UPDATE
       SET program_id = EXCLUDED.program_id
       RETURNING started_at`,
      [req.user.id, req.params.id],
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: "No se encontró el programa publicado" });
    }
    res.json({ startedAt: rows[0].started_at.toISOString() });
  } catch (error) {
    console.error("Error al iniciar programa:", error);
    res.status(500).json({ message: "No se pudo iniciar el programa" });
  }
};

export const completeProgramPhase = async (req, res) => {
  const { id: programId, phaseId } = req.params;
  if (!isUuid(programId) || !isUuid(phaseId)) {
    return res.status(400).json({ message: "El identificador del programa o fase no es válido" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: enrollmentRows } = await client.query(
      `SELECT user_id
       FROM training_program_enrollments
       WHERE user_id = $1 AND program_id = $2
       FOR UPDATE`,
      [req.user.id, programId],
    );
    if (enrollmentRows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(403).json({ message: "Inicia el programa antes de terminar una fase." });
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
      [req.user.id, programId],
    );
    const nextPhase = phaseRows.find((phase) => !phase.completed);
    if (!nextPhase || nextPhase.id !== phaseId) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "La fase no está disponible para terminar o ya fue completada.",
      });
    }

    await client.query(
      `INSERT INTO training_program_phase_completions
         (user_id, program_id, phase_id)
       VALUES ($1, $2, $3)`,
      [req.user.id, programId, phaseId],
    );
    await client.query("COMMIT");
    res.status(201).json({ phaseId, completed: true });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error al completar fase:", error);
    res.status(500).json({ message: "No se pudo completar la fase" });
  } finally {
    client.release();
  }
};

export const resetProgram = async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(400).json({ message: "El identificador del programa no es válido" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT user_id
       FROM training_program_enrollments
       WHERE user_id = $1 AND program_id = $2
       FOR UPDATE`,
      [req.user.id, req.params.id],
    );
    if (rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "No estás inscrito en este programa." });
    }

    await client.query(
      `DELETE FROM training_program_phase_completions
       WHERE user_id = $1 AND program_id = $2`,
      [req.user.id, req.params.id],
    );
    await client.query(
      `UPDATE training_program_enrollments
       SET started_at = NOW()
       WHERE user_id = $1 AND program_id = $2`,
      [req.user.id, req.params.id],
    );
    await client.query("COMMIT");
    res.json({ reset: true });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error al reiniciar programa:", error);
    res.status(500).json({ message: "No se pudo reiniciar el programa" });
  } finally {
    client.release();
  }
};

export const leaveProgram = async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(400).json({ message: "El identificador del programa no es válido" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT user_id
       FROM training_program_enrollments
       WHERE user_id = $1 AND program_id = $2
       FOR UPDATE`,
      [req.user.id, req.params.id],
    );
    if (rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "No estás inscrito en este programa." });
    }

    await client.query(
      `DELETE FROM training_program_phase_completions
       WHERE user_id = $1 AND program_id = $2`,
      [req.user.id, req.params.id],
    );
    await client.query(
      `DELETE FROM training_program_enrollments
       WHERE user_id = $1 AND program_id = $2`,
      [req.user.id, req.params.id],
    );
    await client.query("COMMIT");
    res.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error al abandonar programa:", error);
    res.status(500).json({ message: "No se pudo abandonar el programa" });
  } finally {
    client.release();
  }
};
