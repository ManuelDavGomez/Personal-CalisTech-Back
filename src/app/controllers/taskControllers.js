import { pool } from "../database/connection.js";

const parseCommaSeparatedList = (value) => {
  if (value === undefined || value === null || value === "") return [];

  const items = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(items) || !items.every((item) => typeof item === "string")) {
    return null;
  }

  return items.map((item) => item.trim()).filter(Boolean);
};

const parseLineSeparatedList = (value) => {
  if (value === undefined || value === null || value === "") return [];

  const items = typeof value === "string" ? value.split(/\r?\n/) : value;
  if (!Array.isArray(items) || !items.every((item) => typeof item === "string")) {
    return null;
  }

  return items.map((item) => item.trim()).filter(Boolean);
};

const isSupportedVideoUrl = (value) => {
  if (value === undefined || value === null || value.trim() === "") return true;

  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;

    const hostname = url.hostname.toLowerCase();
    if (
      hostname === "youtu.be" ||
      hostname === "youtube.com" ||
      hostname === "www.youtube.com" ||
      hostname === "m.youtube.com"
    ) {
      const videoId =
        hostname === "youtu.be"
          ? url.pathname.split("/").filter(Boolean)[0]
          : url.searchParams.get("v") ||
            url.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
      return typeof videoId === "string" && /^[A-Za-z0-9_-]{11}$/.test(videoId);
    }

    if (
      hostname === "vimeo.com" ||
      hostname === "www.vimeo.com" ||
      hostname === "player.vimeo.com"
    ) {
      const videoId =
        hostname === "player.vimeo.com"
          ? url.pathname.match(/^\/video\/(\d+)\/?$/)?.[1]
          : url.pathname.match(/^\/(\d+)\/?$/)?.[1];
      return typeof videoId === "string";
    }

    return false;
  } catch {
    return false;
  }
};

const hasUnsupportedVideoUrl = (body) =>
  typeof body?.video_url === "string" &&
  !isSupportedVideoUrl(body.video_url);

const parseExerciseInput = (body) => {
  if (
    typeof body !== "object" ||
    body === null ||
    typeof body.nombre !== "string" ||
    body.nombre.trim().length === 0 ||
    typeof body.dificultad !== "string" ||
    body.dificultad.trim().length === 0 ||
    (body.url_img !== undefined && typeof body.url_img !== "string") ||
    (body.descripcion !== undefined && typeof body.descripcion !== "string") ||
    (body.video_url !== undefined && typeof body.video_url !== "string") ||
    !isSupportedVideoUrl(body.video_url)
  ) {
    return null;
  }

  const parsedLists = {
    musculos: parseCommaSeparatedList(body.musculos),
    categorias: parseCommaSeparatedList(body.categorias),
    pasos: parseCommaSeparatedList(body.pasos),
    materiales: parseCommaSeparatedList(body.materiales),
    progresiones: parseCommaSeparatedList(body.progresiones),
    variantes: parseCommaSeparatedList(body.variantes),
    beneficios: parseLineSeparatedList(body.beneficios),
    consejos: parseLineSeparatedList(body.consejos),
    errores_comunes: parseLineSeparatedList(body.errores_comunes),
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
    JSON.stringify(parsedLists.progresiones),
    JSON.stringify(parsedLists.variantes),
    JSON.stringify(parsedLists.beneficios),
    JSON.stringify(parsedLists.consejos),
    JSON.stringify(parsedLists.errores_comunes),
    body.video_url?.trim() || "",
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
      values.push(musculos.trim().toLowerCase());
      query += ` AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(
          CASE
            WHEN jsonb_typeof(musculos) = 'array' THEN musculos
            ELSE '[]'::jsonb
          END
        ) AS muscle(value)
        WHERE LOWER(BTRIM(muscle.value)) = $${values.length}
      )`;
    }

    if (dificultad) {
      values.push(dificultad.trim().toLowerCase());
      query += ` AND LOWER(BTRIM(dificultad)) = $${values.length}`;
    }

    if (categoria) {
      values.push(categoria.trim().toLowerCase());
      query += ` AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(
          CASE
            WHEN jsonb_typeof(categorias) = 'array' THEN categorias
            ELSE '[]'::jsonb
          END
        ) AS category(value)
        WHERE LOWER(BTRIM(category.value)) = $${values.length}
      )`;
    }

    if (material) {
      values.push(material.trim().toLowerCase());
      query += ` AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(
          CASE
            WHEN jsonb_typeof(materiales) = 'array' THEN materiales
            ELSE '[]'::jsonb
          END
        ) AS material(value)
        WHERE LOWER(BTRIM(material.value)) = $${values.length}
      )`;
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
    const [
      musclesResult,
      difficultiesResult,
      categoriesResult,
      materialsResult,
    ] = await Promise.all([
      pool.query(`
        SELECT MIN(BTRIM(muscle.value)) AS value
        FROM skills s
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE
            WHEN jsonb_typeof(s.musculos) = 'array' THEN s.musculos
            ELSE '[]'::jsonb
          END
        ) AS muscle(value)
        WHERE BTRIM(muscle.value) <> ''
        GROUP BY LOWER(BTRIM(muscle.value))
        ORDER BY value
      `),
      pool.query(`
        SELECT MIN(BTRIM(dificultad)) AS value
        FROM skills
        WHERE dificultad IS NOT NULL AND BTRIM(dificultad) <> ''
        GROUP BY LOWER(BTRIM(dificultad))
        ORDER BY value
      `),
      pool.query(`
        SELECT MIN(BTRIM(category.value)) AS value
        FROM skills s
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE
            WHEN jsonb_typeof(s.categorias) = 'array' THEN s.categorias
            ELSE '[]'::jsonb
          END
        ) AS category(value)
        WHERE BTRIM(category.value) <> ''
        GROUP BY LOWER(BTRIM(category.value))
        ORDER BY value
      `),
      pool.query(`
        SELECT MIN(BTRIM(material.value)) AS value
        FROM skills s
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE
            WHEN jsonb_typeof(s.materiales) = 'array' THEN s.materiales
            ELSE '[]'::jsonb
          END
        ) AS material(value)
        WHERE BTRIM(material.value) <> ''
        GROUP BY LOWER(BTRIM(material.value))
        ORDER BY value
      `),
    ]);

    res.json({
      musculos: musclesResult.rows.map((row) => row.value),
      dificultades: difficultiesResult.rows.map((row) => row.value),
      categorias: categoriesResult.rows.map((row) => row.value),
      materiales: materialsResult.rows.map((row) => row.value),
    });
  } catch (error) {
    console.error("Error obteniendo filtros de ejercicios:", error);
    res.status(500).json({
      message: "No se pudieron obtener las opciones de filtros.",
    });
  }
};


export const createTask = async (req, res) => {
  if (hasUnsupportedVideoUrl(req.body)) {
    return res.status(400).json({
      message: "El video debe ser un enlace HTTPS válido de YouTube o Vimeo.",
    });
  }

  const values = parseExerciseInput(req.body);
  if (!values) {
    return res.status(400).json({
      message: "Completa el nombre, la dificultad y las listas con datos válidos.",
    });
  }

  try {
    const newTask = await pool.query(
      `INSERT INTO skills
      (nombre, musculos, dificultad, url_img, categorias, pasos, descripcion,
       materiales, progresiones, variantes, beneficios, consejos, errores_comunes, video_url)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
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

  if (hasUnsupportedVideoUrl(req.body)) {
    return res.status(400).json({
      message: "El video debe ser un enlace HTTPS válido de YouTube o Vimeo.",
    });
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
           categorias = $6, pasos = $7, descripcion = $8, materiales = $9,
           progresiones = $10, variantes = $11, beneficios = $12,
           consejos = $13, errores_comunes = $14, video_url = $15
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
