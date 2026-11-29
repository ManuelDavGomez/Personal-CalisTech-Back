import { pool } from "../database/connection.js";

const parseCommaSeparatedList = (value) => {
  if (value === undefined || value === null || value === "") return [];

  const items = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(items) || !items.every((item) => typeof item === "string")) {
    return null;
  }

  return items.map((item) => item.trim()).filter(Boolean);
};

const parseExerciseInput = (body) => {
  if (
    typeof body !== "object" ||
    body === null ||
    typeof body.nombre !== "string" ||
    body.nombre.trim().length === 0 ||
    typeof body.dificultad !== "string" ||
    body.dificultad.trim().length === 0 ||
    (body.url_img !== undefined && typeof body.url_img !== "string") ||
    (body.descripcion !== undefined && typeof body.descripcion !== "string")
  ) {
    return null;
  }

  const parsedLists = {
    musculos: parseCommaSeparatedList(body.musculos),
    categorias: parseCommaSeparatedList(body.categorias),
    pasos: parseCommaSeparatedList(body.pasos),
    materiales: parseCommaSeparatedList(body.materiales),
  };
  if (Object.values(parsedLists).some((value) => value === null)) return null;

  return [
    body.nombre.trim(),
    JSON.stringify(parsedLists.musculos),
    body.dificultad.trim(),
    body.url_img || "",
    JSON.stringify(parsedLists.categorias),
    JSON.stringify(parsedLists.pasos),
    body.descripcion || "",
    JSON.stringify(parsedLists.materiales),
  ];
};

export const getExercises = async (req, res) => {
  try {
    const {
      musculos,
      dificultad,
      texto,
      categoria,
      material,
      limit,
      offset,
    } = req.query;

    let query = `SELECT * FROM skills WHERE 1=1`;
    const values = [];

    if (texto) {
      values.push(`%${texto}%`);
      query += ` AND nombre ILIKE $${values.length}`;
    }

    if (musculos) {
      values.push(JSON.stringify([musculos]));
      query += ` AND musculos @> $${values.length}::jsonb`;
    }

    if (dificultad) {
      values.push(dificultad);
      query += ` AND dificultad = $${values.length}`;
    }

    if (categoria) {
      values.push(JSON.stringify([categoria]));
      query += ` AND categorias @> $${values.length}::jsonb`;
    }

    if (material) {
      values.push(JSON.stringify([material]));
      query += ` AND materiales @> $${values.length}::jsonb`;
    }

    query += ` ORDER BY nombre ASC`;

    if (limit !== undefined) {
      const parsedLimit = Number(limit);
      const parsedOffset = Number(offset ?? 0);
      if (
        !Number.isInteger(parsedLimit) ||
        parsedLimit < 1 ||
        parsedLimit > 50 ||
        !Number.isInteger(parsedOffset) ||
        parsedOffset < 0
      ) {
        return res.status(400).json({
          message: "La paginación solicitada no es válida.",
        });
      }

      values.push(parsedLimit);
      query += ` LIMIT $${values.length}`;
      values.push(parsedOffset);
      query += ` OFFSET $${values.length}`;
    }

    const { rows } = await pool.query(query, values);
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      message: "Error obteniendo ejercicios",
    });
  }
};

export const getExerciseFilters = async (_req, res) => {
  try {
    const [categoriesResult, materialsResult] = await Promise.all([
      pool.query(`
        SELECT DISTINCT category.value AS value
        FROM skills s
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE
            WHEN jsonb_typeof(s.categorias) = 'array' THEN s.categorias
            ELSE '[]'::jsonb
          END
        ) AS category(value)
        WHERE BTRIM(category.value) <> ''
        ORDER BY category.value
      `),
      pool.query(`
        SELECT DISTINCT material.value AS value
        FROM skills s
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE
            WHEN jsonb_typeof(s.materiales) = 'array' THEN s.materiales
            ELSE '[]'::jsonb
          END
        ) AS material(value)
        WHERE BTRIM(material.value) <> ''
        ORDER BY material.value
      `),
    ]);

    res.json({
      categorias: categoriesResult.rows.map((row) => row.value),
      materiales: materialsResult.rows.map((row) => row.value),
    });
  } catch (error) {
    console.error("Error obteniendo filtros de ejercicios:", error);
    res.status(500).json({
      message: "No se pudieron obtener las categorías y materiales.",
    });
  }
};


export const createTask = async (req, res) => {
  const values = parseExerciseInput(req.body);
  if (!values) {
    return res.status(400).json({
      message: "Completa el nombre, la dificultad y las listas con datos válidos.",
    });
  }

  try {
    const newTask = await pool.query(
      `INSERT INTO skills
      (nombre, musculos, dificultad, url_img, categorias, pasos, descripcion, materiales)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *`,
      values,
    );
    res.status(201).json(newTask.rows[0]);
  } catch (error) {
    console.error("Error creando ejercicio:", error);
    res.status(500).json({
      message: "Error creando ejercicio.",
    });
  }
};

export const updateTask = async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: "El identificador del ejercicio no es válido." });
  }

  const values = parseExerciseInput(req.body);
  if (!values) {
    return res.status(400).json({
      message: "Completa el nombre, la dificultad y las listas con datos válidos.",
    });
  }

  try {
    const result = await pool.query(
      `UPDATE skills
       SET nombre = $2, musculos = $3, dificultad = $4, url_img = $5,
           categorias = $6, pasos = $7, descripcion = $8, materiales = $9
       WHERE id = $1
       RETURNING *`,
      [id, ...values],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: "No se encontró el ejercicio." });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error("Error actualizando ejercicio:", error);
    res.status(500).json({ message: "No se pudo actualizar el ejercicio." });
  }
};

export const deleteTask = async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: "El identificador del ejercicio no es válido." });
  }

  try {
    const result = await pool.query("DELETE FROM skills WHERE id = $1", [id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ message: "No se encontró el ejercicio." });
    }
    res.status(204).end();
  } catch (error) {
    if (error.code === "23001" || error.code === "23503") {
      return res.status(409).json({
        message:
          "No se puede eliminar este ejercicio porque forma parte de una rutina.",
      });
    }
    console.error("Error eliminando ejercicio:", error);
    res.status(500).json({ message: "No se pudo eliminar el ejercicio." });
  }
};
