import { z } from 'zod';

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

// Cuenta caracteres Unicode (puntos de código), no unidades UTF-16: un emoji cuenta como 1.
const countCharacters = (value: string): number => Array.from(value).length;

// Correo normalizado: sin espacios en los extremos y en minúsculas. La longitud se comprueba antes
// que el formato para no pasar entradas enormes por la expresión regular de validación.
export const emailSchema = z
  .string({ error: 'El correo es obligatorio' })
  .trim()
  .toLowerCase()
  .min(1, { error: 'El correo es obligatorio' })
  .max(EMAIL_MAX_LENGTH, { error: 'El correo es demasiado largo' })
  .pipe(z.email({ error: 'El correo no es válido' }));

// La contraseña se valida tal cual: nunca se recorta ni se cambia de mayúsculas o forma Unicode.
// Sin reglas de composición (mayúsculas, números, símbolos): solo longitud.
export const newPasswordSchema = z
  .string({ error: 'La contraseña es obligatoria' })
  .refine((value) => countCharacters(value) >= PASSWORD_MIN_LENGTH, {
    error: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`,
  })
  .refine((value) => countCharacters(value) <= PASSWORD_MAX_LENGTH, {
    error: `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres`,
  });

// En el login no se exige el mínimo (solo no vacía y con tope) para no revelar la política ni
// responder 400 a contraseñas antiguas; el tope evita hashear entradas enormes.
export const loginPasswordSchema = z
  .string({ error: 'La contraseña es obligatoria' })
  .refine((value) => value.length > 0, { error: 'La contraseña es obligatoria' })
  .refine((value) => countCharacters(value) <= PASSWORD_MAX_LENGTH, {
    error: `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres`,
  });

// Objetos estrictos: se rechazan campos desconocidos (p. ej. un userId enviado por el cliente).
export const registerRequestSchema = z.strictObject({
  email: emailSchema,
  password: newPasswordSchema,
});

export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: loginPasswordSchema,
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type RegisterRequestInput = z.input<typeof registerRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type LoginRequestInput = z.input<typeof loginRequestSchema>;

// ---- Respuestas de la API de autenticación ----

// Usuario "público": nunca incluye hashes ni datos internos.
export const authUserSchema = z.strictObject({
  id: z.uuid(),
  email: z.string().min(1),
});

// Respuesta de las rutas que devuelven una sesión: POST /api/auth/register (201), POST
// /api/auth/login (200) y GET /api/auth/session (200). El identificador de sesión NO viaja en el
// cuerpo: solo en la cookie HttpOnly. csrfToken es el token que el cliente enviará en X-CSRF-Token en
// las peticiones autenticadas que cambian estado (se guarda en memoria, no en localStorage).
export const authSessionResponseSchema = z.strictObject({
  user: authUserSchema,
  csrfToken: z.string().min(1),
});

// Mismo contenido para el login y la sesión actual.
export const loginResponseSchema = authSessionResponseSchema;

// Respuesta de POST /api/auth/register (201). El registro NO crea sesión ni cookie: la cuenta queda
// pendiente de verificar el correo. `emailSent` indica si se pudo enviar el correo de verificación;
// si es false (fallo del proveedor o envío no configurado) la persona puede pedir el reenvío.
export const registerResponseSchema = z.strictObject({
  user: authUserSchema,
  emailSent: z.boolean(),
});

// POST /api/auth/verify-email: el token viaja en el cuerpo (nunca en la URL de la API). El formato
// exacto se comprueba en el servidor; aquí solo se acota para no procesar entradas enormes.
export const verifyEmailRequestSchema = z.strictObject({
  token: z
    .string({ error: 'El enlace de verificación no es válido' })
    .min(1, { error: 'El enlace de verificación no es válido' })
    .max(200, { error: 'El enlace de verificación no es válido' }),
});
export const verifyEmailResponseSchema = z.strictObject({ verified: z.literal(true) });

// POST /api/auth/verification/resend: respuesta idéntica exista o no la cuenta (no revela si un
// correo está registrado).
export const resendVerificationRequestSchema = z.strictObject({ email: emailSchema });
export const resendVerificationResponseSchema = z.strictObject({ status: z.literal('accepted') });

export type AuthUser = z.infer<typeof authUserSchema>;
export type AuthSessionResponse = z.infer<typeof authSessionResponseSchema>;
export type LoginResponse = AuthSessionResponse;
export type RegisterResponse = z.infer<typeof registerResponseSchema>;
export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;
export type VerifyEmailResponse = z.infer<typeof verifyEmailResponseSchema>;
export type ResendVerificationRequest = z.infer<typeof resendVerificationRequestSchema>;
