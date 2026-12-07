import express from "express";
import cors from "cors";
import { pool } from "./app/database/connection.js";
import authRoutes from "./app/routes/auth.routes.js";
import taskRoutes from "./app/routes/task.routes.js";
import statsRoutes from "./app/routes/stats.routes.js";
import workoutRoutes from "./app/routes/workout.routes.js";
import routineRoutes from "./app/routes/routine.routes.js";
import programRoutes from "./app/routes/program.routes.js";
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
app.use("/programs", programRoutes);
app.use("/admin", adminRoutes);

const startServer = async () => {
  const client = await pool.connect();
  client.release();
  await pool.query(`
    ALTER TABLE skills
      ADD COLUMN IF NOT EXISTS progresiones JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS variantes JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS video_url TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS beneficios JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS consejos JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS errores_comunes JSONB NOT NULL DEFAULT '[]'::jsonb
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
      target_type TEXT NOT NULL DEFAULT 'reps' CHECK (target_type IN ('reps', 'duration')),
      duration_seconds INTEGER CHECK (duration_seconds BETWEEN 1 AND 600),
      PRIMARY KEY (routine_id, position),
      UNIQUE (routine_id, exercise_id)
    )
  `);
  await pool.query(`
    ALTER TABLE workout_routine_exercises
      ADD COLUMN IF NOT EXISTS target_type TEXT NOT NULL DEFAULT 'reps'
        CHECK (target_type IN ('reps', 'duration')),
      ADD COLUMN IF NOT EXISTS duration_seconds INTEGER
        CHECK (duration_seconds BETWEEN 1 AND 600)
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS training_programs (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      target_skill TEXT NOT NULL,
      description TEXT NOT NULL,
      difficulty TEXT NOT NULL CHECK (difficulty IN ('Principiante', 'Intermedio', 'Avanzado')),
      cover_image_url TEXT NOT NULL DEFAULT '',
      is_published BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS training_program_phases (
      id UUID PRIMARY KEY,
      program_id UUID NOT NULL REFERENCES training_programs(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position >= 0),
      title TEXT NOT NULL,
      weeks INTEGER NOT NULL CHECK (weeks BETWEEN 1 AND 52),
      description TEXT NOT NULL DEFAULT '',
      routine_id UUID NOT NULL REFERENCES workout_routines(id) ON DELETE RESTRICT,
      required_sessions INTEGER NOT NULL CHECK (required_sessions BETWEEN 1 AND 50),
      UNIQUE (program_id, position)
    )
  `);
  await pool.query(`
    ALTER TABLE training_program_phases
      ADD COLUMN IF NOT EXISTS goal TEXT NOT NULL DEFAULT ''
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS training_program_phase_exercises (
      phase_id UUID NOT NULL REFERENCES training_program_phases(id) ON DELETE CASCADE,
      exercise_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE RESTRICT,
      position INTEGER NOT NULL CHECK (position >= 0),
      sets INTEGER NOT NULL CHECK (sets BETWEEN 1 AND 20),
      reps INTEGER NOT NULL CHECK (reps BETWEEN 1 AND 100),
      target_type TEXT NOT NULL DEFAULT 'reps'
        CHECK (target_type IN ('reps', 'duration')),
      duration_seconds INTEGER
        CHECK (duration_seconds BETWEEN 1 AND 600),
      PRIMARY KEY (phase_id, position),
      UNIQUE (phase_id, exercise_id)
    )
  `);
  await pool.query(`
    INSERT INTO training_program_phase_exercises
      (phase_id, exercise_id, position, sets, reps, target_type, duration_seconds)
    SELECT phase.id, routine_exercise.exercise_id, routine_exercise.position,
           routine_exercise.sets, routine_exercise.reps,
           routine_exercise.target_type, routine_exercise.duration_seconds
    FROM training_program_phases phase
    JOIN workout_routine_exercises routine_exercise
      ON routine_exercise.routine_id = phase.routine_id
    ON CONFLICT DO NOTHING
  `);
  await pool.query(`
    ALTER TABLE training_program_phases
      ALTER COLUMN routine_id DROP NOT NULL
  `);
  await pool.query(`
    UPDATE training_program_phases SET routine_id = NULL
    WHERE routine_id IS NOT NULL
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS training_program_enrollments (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      program_id UUID NOT NULL REFERENCES training_programs(id) ON DELETE CASCADE,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, program_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS training_program_phase_completions (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      program_id UUID NOT NULL REFERENCES training_programs(id) ON DELETE CASCADE,
      phase_id UUID NOT NULL REFERENCES training_program_phases(id) ON DELETE CASCADE,
      completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, phase_id)
    )
  `);
  await pool.query(`
    ALTER TABLE workouts
      ADD COLUMN IF NOT EXISTS program_id UUID
        REFERENCES training_programs(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS program_phase_id UUID
        REFERENCES training_program_phases(id) ON DELETE SET NULL
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS workouts_program_progress_idx
      ON workouts (user_id, program_phase_id)
      WHERE program_phase_id IS NOT NULL
  `);
  app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
  });
};

startServer().catch((error) => {
  console.error("No se pudo iniciar el servidor o preparar la base de datos:", error);
  process.exit(1);
});