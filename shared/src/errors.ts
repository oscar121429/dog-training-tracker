import { z } from 'zod';

// Códigos de error que la API de autenticación puede devolver (además de los genéricos de
// INTERNAL_ERROR, NOT_FOUND, INVALID_JSON, PAYLOAD_TOO_LARGE y BAD_REQUEST).
export const API_ERROR_CODES = {
  validationError: 'VALIDATION_ERROR',
  originNotAllowed: 'ORIGIN_NOT_ALLOWED',
  unsupportedMediaType: 'UNSUPPORTED_MEDIA_TYPE',
  emailTaken: 'EMAIL_TAKEN',
  // Registro cerrado (REGISTRATION_OPEN distinto de "true"): HTTP 403.
  registrationClosed: 'REGISTRATION_CLOSED',
  passwordTooCommon: 'PASSWORD_TOO_COMMON',
  invalidCredentials: 'INVALID_CREDENTIALS',
  unauthenticated: 'UNAUTHENTICATED',
  csrfInvalid: 'CSRF_INVALID',
  rateLimited: 'RATE_LIMITED',
  emailNotVerified: 'EMAIL_NOT_VERIFIED',
  invalidVerificationToken: 'INVALID_VERIFICATION_TOKEN',
  petLimitReached: 'PET_LIMIT_REACHED',
  exerciseLimitReached: 'EXERCISE_LIMIT_REACHED',
  // Ejercicio o nivel con sesiones de entrenamiento registradas: no se puede eliminar ni quitar.
  exerciseInUse: 'EXERCISE_IN_USE',
  // Planificación: puntuar en un turno desactivado, puntuar un ejercicio que no está en el plan y superar
  // el máximo de ejercicios del plan, 30 en total (todos con HTTP 409).
  shiftDisabled: 'SHIFT_DISABLED',
  exerciseNotInPlan: 'EXERCISE_NOT_IN_PLAN',
  planLimitReached: 'PLAN_LIMIT_REACHED',
  // Fotografía de mascota con contenido no válido (formato, tamaño, dimensiones; HTTP 400).
  invalidImage: 'INVALID_IMAGE',
} as const;

// Detalle de un error de validación: la ruta del campo ("email", "password"; vacía si afecta al
// cuerpo entero) y un mensaje seguro. Nunca incluye el valor enviado por el cliente.
export const apiErrorDetailSchema = z.strictObject({
  path: z.string(),
  message: z.string(),
});

// Formato de error de la API: { error: { code, message } } y, solo en VALIDATION_ERROR, `details`.
export const apiErrorResponseSchema = z.strictObject({
  error: z.strictObject({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.array(apiErrorDetailSchema).optional(),
  }),
});

export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>;
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;
