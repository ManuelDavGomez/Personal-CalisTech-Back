import { z } from "zod";

export const registerSchema = z.object({
  username: z.string().trim().min(1, "El nombre de usuario es obligatorio"),
  email: z.string().trim().email("Ingresa un correo electrónico válido"),
  password: z.string().min(1, "La contraseña es obligatoria"),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Ingresa un correo electrónico válido"),
  password: z.string().min(1, "La contraseña es obligatoria"),
});
