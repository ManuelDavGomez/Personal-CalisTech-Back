import { pool } from "../database/connection.js";

const PAGE_SIZE = 20;
const USER_FILTERS = new Set(["all", "member", "admin", "active", "inactive"]);

export const getAdminUsers = async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const filter = typeof req.query.filter === "string" ? req.query.filter : "all";
  const page = Number(req.query.page ?? 1);
  const maxPage = Math.floor(2_147_483_647 / PAGE_SIZE);

  if (search.length > 100) {
    return res.status(400).json({ message: "La búsqueda no puede superar 100 caracteres." });
  }
  if (!USER_FILTERS.has(filter)) {
    return res.status(400).json({ message: "El filtro de usuarios no es válido." });
  }
  if (!Number.isSafeInteger(page) || page < 1 || page > maxPage) {
    return res.status(400).json({ message: "La página solicitada no es válida." });
  }

  const filterClause = `
    ($1 = '' OR u.username ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%')
    AND (
      $2 = 'all'
      OR ($2 = 'member' AND LOWER(COALESCE(u.role, 'user')) <> 'admin')
      OR ($2 = 'admin' AND LOWER(COALESCE(u.role, 'user')) = 'admin')
      OR ($2 = 'active' AND EXISTS (SELECT 1 FROM workouts activity WHERE activity.user_id = u.id))
      OR ($2 = 'inactive' AND NOT EXISTS (SELECT 1 FROM workouts activity WHERE activity.user_id = u.id))
    )
  `;

  try {
    const offset = (page - 1) * PAGE_SIZE;
    const [usersResult, countResult, summaryResult] = await Promise.all([
      pool.query(
        `SELECT
           u.id,
           u.username,
           u.email,
           COALESCE(u.role, 'user') AS role,
           COUNT(w.id)::int AS "workoutCount",
           COALESCE(SUM(w.duration_seconds), 0)::float8 AS "totalDurationSeconds",
           MAX(w.date) AS "lastWorkoutAt"
         FROM users u
         LEFT JOIN workouts w ON w.user_id = u.id
         WHERE ${filterClause}
         GROUP BY u.id
         ORDER BY MAX(w.date) DESC NULLS LAST, u.username ASC
         LIMIT $3 OFFSET $4`,
        [search, filter, PAGE_SIZE, offset],
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total
         FROM users u
         WHERE ${filterClause}`,
        [search, filter],
      ),
      pool.query(`
        SELECT
          (SELECT COUNT(*)::int FROM users) AS "totalUsers",
          (SELECT COUNT(*)::int FROM users WHERE LOWER(COALESCE(role, 'user')) <> 'admin') AS "totalMembers",
          (SELECT COUNT(*)::int FROM users WHERE LOWER(COALESCE(role, 'user')) = 'admin') AS "totalAdmins",
          (SELECT COUNT(DISTINCT w.user_id)::int
           FROM workouts w
           JOIN users u ON u.id = w.user_id
           WHERE LOWER(COALESCE(u.role, 'user')) <> 'admin') AS "activeUsers",
          (SELECT COUNT(*)::int FROM workouts) AS "totalWorkouts"
      `),
    ]);

    return res.json({
      users: usersResult.rows.map((row) => ({
        id: String(row.id),
        username: row.username,
        email: row.email,
        role: row.role,
        workoutCount: row.workoutCount,
        totalDurationSeconds: row.totalDurationSeconds,
        lastWorkoutAt: row.lastWorkoutAt ? row.lastWorkoutAt.toISOString() : null,
      })),
      totalMatching: countResult.rows[0].total,
      page,
      pageSize: PAGE_SIZE,
      summary: summaryResult.rows[0],
    });
  } catch (error) {
    console.error("Error al consultar usuarios para el administrador:", error);
    return res.status(500).json({ message: "No se pudieron cargar los usuarios." });
  }
};
