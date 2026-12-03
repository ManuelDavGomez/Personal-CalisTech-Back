import express from "express";
import cors from "cors";
import { pool } from "./app/database/connection.js";
import authRoutes from "./app/routes/auth.routes.js";
import taskRoutes from "./app/routes/task.routes.js";
import statsRoutes from "./app/routes/stats.routes.js";
import workoutRoutes from "./app/routes/workout.routes.js";
import routineRoutes from "./app/routes/routine.routes.js";
import adminRoutes from "./app/routes/admin.routes.js";

const app = express();
const port = Number(process.env.PORT) || 3000;
app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true,
  }),
);
app.use(express.json());

app.get("/", (req, res) => {
  res.send("Hello, World!");
});

app.use("/auth", authRoutes);
app.use("/exercises", taskRoutes);
app.use("/stats", statsRoutes);
app.use("/workouts", workoutRoutes);
app.use("/routines", routineRoutes);
app.use("/admin", adminRoutes);

const startServer = async () => {
  const client = await pool.connect();
  client.release();
  await pool.query(`
    ALTER TABLE skills
      ADD COLUMN IF NOT EXISTS progresiones JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS variantes JSONB NOT NULL DEFAULT '[]'::jsonb
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS workouts (
      id UUID PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      date TIMESTAMPTZ NOT NULL,
      duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
      exercises JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(
    "CREATE INDEX IF NOT EXISTS workouts_user_date_idx ON workouts (user_id, date DESC)",
  );
  await pool.query(`
    CREATE TABLE IF NOT EXISTS workout_routines (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS workout_routine_exercises (
      routine_id UUID NOT NULL REFERENCES workout_routines(id) ON DELETE CASCADE,
      exercise_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE RESTRICT,
      position INTEGER NOT NULL CHECK (position >= 0),
      sets INTEGER NOT NULL CHECK (sets BETWEEN 1 AND 20),
      reps INTEGER NOT NULL CHECK (reps BETWEEN 1 AND 100),
      PRIMARY KEY (routine_id, position),
      UNIQUE (routine_id, exercise_id)
    )
  `);
  app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
  });
};

startServer().catch((error) => {
  console.error("No se pudo iniciar el servidor o preparar la base de datos:", error);
  process.exit(1);
});

if (process.env.NODE_ENV !== "production") {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Servidor en puerto ${PORT}`));
}