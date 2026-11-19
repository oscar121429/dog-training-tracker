import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES, apiErrorResponseSchema } from './errors.js';

describe('apiErrorResponseSchema', () => {
  it('acepta el formato { error: { code, message } }', () => {
    const body = { error: { code: 'EMAIL_TAKEN', message: 'Ya existe una cuenta con ese correo' } };
    expect(apiErrorResponseSchema.parse(body)).toEqual(body);
  });

  it('acepta details opcionales con path y message', () => {
    const body = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Los datos enviados no son válidos',
        details: [
          { path: 'email', message: 'El correo no es válido' },
          { path: '', message: 'Campo no permitido' },
        ],
      },
    };
    expect(apiErrorResponseSchema.parse(body)).toEqual(body);
  });

  it('rechaza campos extra (p. ej. trazas) y la falta de code o message', () => {
    expect(
      apiErrorResponseSchema.safeParse({ error: { code: 'X', message: 'm', stack: 'traza' } })
        .success,
    ).toBe(false);
    expect(apiErrorResponseSchema.safeParse({ error: { code: 'X' } }).success).toBe(false);
    expect(apiErrorResponseSchema.safeParse({ error: { message: 'm' } }).success).toBe(false);
    expect(apiErrorResponseSchema.safeParse({ code: 'X', message: 'm' }).success).toBe(false);
  });

  it('rechaza details con campos de más (no se permite reflejar valores)', () => {
    expect(
      apiErrorResponseSchema.safeParse({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'm',
          details: [{ path: 'email', message: 'm', value: 'ana@example.com' }],
        },
      }).success,
    ).toBe(false);
  });
});

describe('API_ERROR_CODES', () => {
  it('contiene los códigos acordados', () => {
    expect(API_ERROR_CODES).toEqual({
      validationError: 'VALIDATION_ERROR',
      originNotAllowed: 'ORIGIN_NOT_ALLOWED',
      unsupportedMediaType: 'UNSUPPORTED_MEDIA_TYPE',
      emailTaken: 'EMAIL_TAKEN',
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
      exerciseInUse: 'EXERCISE_IN_USE',
      shiftDisabled: 'SHIFT_DISABLED',
      exerciseNotInPlan: 'EXERCISE_NOT_IN_PLAN',
      planLimitReached: 'PLAN_LIMIT_REACHED',
      invalidImage: 'INVALID_IMAGE',
    });
  });
});
