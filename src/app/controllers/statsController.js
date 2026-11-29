import { pool } from "../database/connection.js";

export const getStats = async (req, res) => {
  try {
    // 1. El query SQL para contar todos los registros de la tabla users
    const query = "SELECT COUNT(*) AS total FROM users";

    // 2. Ejecutamos la consulta en PostgreSQL
    const result = await pool.query(query);

    // 3. PostgreSQL devuelve el COUNT como texto (ej: "2"), lo pasamos a número entero
    const totalUsers = parseInt(result.rows[0].total, 10);

    // 4. Enviamos la respuesta en formato JSON lista para tus estadísticas
    return res.status(200).json({
      success: true,
      metric: "total_users",
      value: totalUsers,
    });
  } catch (error) {
    console.error("Error al consultar la base de datos:", error);
    return res.status(500).json({
      success: false,
      message: "Error al obtener el total de usuarios",
    });
  }
};

export const getExcerciseStats = async (req, res) => {
  try {
    // 1. El query SQL para contar todos los registros de la tabla skills
    const query = "SELECT COUNT(*) AS total FROM skills";

    // 2. Ejecutamos la consulta en PostgreSQL
    const result = await pool.query(query);

    // 3. PostgreSQL devuelve el COUNT como texto (ej: "2"), lo pasamos a número entero
    const totalExcercises = parseInt(result.rows[0].total, 10);

    // 4. Enviamos la respuesta en formato JSON lista para tus estadísticas
    return res.status(200).json({
      success: true,
      metric: "total_excercises",
      value: totalExcercises,
    });
  } catch (error) {
    console.error("Error al consultar la base de datos:", error);
    return res.status(500).json({
      success: false,
      message: "Error al obtener el total de ejercicios",
    });
  }
};

export const getDashboardStats = async (_req, res) => {
  try {
    const [totalsResult, difficultyResult, recentRoutinesResult] =
      await Promise.all([
        pool.query(`
          SELECT
            (SELECT COUNT(*) FROM users)::int AS "totalUsers",
            (SELECT COUNT(*) FROM skills)::int AS "totalExercises",
            (SELECT COUNT(*) FROM workout_routines)::int AS "totalRoutines",
            (SELECT COUNT(*) FROM workout_routine_exercises)::int AS "exercisesInRoutines"
        `),
        pool.query(`
          SELECT dificultad AS difficulty, COUNT(*)::int AS total
          FROM skills
          WHERE dificultad IS NOT NULL AND BTRIM(dificultad) <> ''
          GROUP BY dificultad
          ORDER BY total DESC, dificultad ASC
        `),
        pool.query(`
          SELECT
            r.id,
            r.name,
            r.difficulty,
            r.created_at AS "createdAt",
            COUNT(re.exercise_id)::int AS exercises
          FROM workout_routines r
          LEFT JOIN workout_routine_exercises re ON re.routine_id = r.id
          GROUP BY r.id
          ORDER BY r.created_at DESC
          LIMIT 5
        `),
      ]);

    return res.status(200).json({
      ...totalsResult.rows[0],
      exercisesByDifficulty: difficultyResult.rows,
      recentRoutines: recentRoutinesResult.rows,
    });
  } catch (error) {
    console.error("Error al consultar el resumen del dashboard:", error);
    return res.status(500).json({
      message: "No se pudieron obtener las estadísticas del dashboard.",
    });
  }
};
