import { pool } from "../database/connection.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import { loginSchema, registerSchema } from "../schemas/authSchema.js";

dotenv.config();

const sessionCookie = (token, maxAge) => {
  const isProduction = process.env.NODE_ENV === "production";
  const sameSite = isProduction ? "None" : "Lax";
  const secure = isProduction ? "; Secure" : "";
  return `routesthenics_session=${token}; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=${maxAge}${secure}`;
};

export const getCurrentUser = async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, username, email, role FROM users WHERE id = $1",
      [req.user.id],
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ message: "La sesión ya no es válida" });
    }

    return res.json({ user: result.rows[0] });
  } catch (error) {
    console.error("Error al consultar el usuario autenticado:", error);
    return res.status(500).json({ message: "Error interno del servidor" });
  }
};

export const logoutUser = (_req, res) => {
  res.setHeader("Set-Cookie", sessionCookie("", 0));
  res.status(204).end();
};

const ensureRoleColumn = async () => {
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'user'
  `);
};

export const registerUser = async (req, res) => {
  let client;
  try {
    const validation = registerSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({
        message: validation.error.issues[0]?.message ?? "Datos inválidos",
      });
    }
    const { username, email, password } = validation.data;

    await ensureRoleColumn();

    const hashedPassword = await bcrypt.hash(password, 10);
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(716205, 1)");

    const existingUsername = await client.query(
      "SELECT 1 FROM users WHERE LOWER(BTRIM(username)) = LOWER($1) LIMIT 1",
      [username],
    );
    if (existingUsername.rows.length > 0) {
      await client.query("ROLLBACK");
      return res
        .status(400)
        .json({ message: "El nombre de usuario ya está registrado" });
    }

    const existingEmail = await client.query(
      "SELECT 1 FROM users WHERE email = $1 LIMIT 1",
      [email],
    );
    if (existingEmail.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ message: "El email ya está registrado" });
    }

    const result = await client.query(
      "INSERT INTO users (username, email, password, role) VALUES ($1, $2, $3, 'user') RETURNING id, username, email, role",
      [username, email, hashedPassword],
    );

    await client.query("COMMIT");
    return res.status(201).json({
      message: "Usuario registrado exitosamente",
      user: result.rows[0],
    });
  } catch (error) {
    if (client) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Error al revertir el registro:", rollbackError);
      }
    }
    console.error("Error al registrar usuario:", error);
    return res.status(500).json({ message: "Error interno del servidor" });
  } finally {
    client?.release();
  }
};

export const loginUser = async (req, res) => {
  try {
    const validation = loginSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({
        error: validation.error.issues[0]?.message ?? "Datos inválidos",
      });
    }
    const { email, password } = validation.data;

    await ensureRoleColumn();

    const result = await pool.query(
      "SELECT id, username, email, password, role FROM users WHERE email = $1",
      [email],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "Usuario no encontrado",
      });
    }

    const user = result.rows[0];
    const validPassword = await bcrypt.compare(password, user.password);

    if (!validPassword) {
      return res.status(401).json({
        error: "Contraseña incorrecta",
      });
    }

    const token = jwt.sign(
      {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role || "user",
      },
      process.env.ROUTESTHENICS_SECRET_KEY ||
        process.env.JWT_SECRET ||
        "dev-secret",
      {
        expiresIn: "1h",
      },
    );

    res.setHeader("Set-Cookie", sessionCookie(token, 3600));
    res.json({
      message: "Login exitoso",
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role || "user",
      },
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Error del servidor",
    });
  }
};
