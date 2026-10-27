import { resendVerificationResponseSchema, verifyEmailResponseSchema } from '@dog-training/shared';

// Resultado de cada operación, sin exponer detalles del servidor ni del error.
export type VerifyEmailOutcome = 'verified' | 'invalid' | 'rate_limited' | 'error';
export type ResendOutcome = 'accepted' | 'rate_limited' | 'invalid_email' | 'error';

const postJson = async (path: string, body: unknown): Promise<Response> =>
  fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const errorCodeOf = (body: unknown): string | undefined => {
  if (typeof body !== 'object' || body === null) return undefined;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
};

// Confirma la verificación del correo. Es una acción EXPLÍCITA de la persona (POST desde la página
// intermedia): abrir o escanear el enlace del correo no consume el token. El token va en el cuerpo,
// nunca en la URL de la API.
export const verifyEmail = async (token: string): Promise<VerifyEmailOutcome> => {
  try {
    const response = await postJson('/api/auth/verify-email', { token });
    const body = await readJson(response);
    if (response.ok) {
      return verifyEmailResponseSchema.safeParse(body).success ? 'verified' : 'error';
    }
    if (response.status === 429) return 'rate_limited';
    // Enlace inválido, caducado, usado o malformado: la misma respuesta para todos.
    if (errorCodeOf(body) === 'INVALID_VERIFICATION_TOKEN') return 'invalid';
    if (errorCodeOf(body) === 'VALIDATION_ERROR') return 'invalid';
    return 'error';
  } catch {
    return 'error';
  }
};

// Pide un nuevo correo de verificación. La respuesta es siempre la misma (202) exista o no la cuenta:
// la interfaz no debe insinuar si el correo está registrado.
export const resendVerification = async (email: string): Promise<ResendOutcome> => {
  try {
    const response = await postJson('/api/auth/verification/resend', { email });
    const body = await readJson(response);
    if (response.status === 202) {
      return resendVerificationResponseSchema.safeParse(body).success ? 'accepted' : 'error';
    }
    if (response.status === 429) return 'rate_limited';
    if (errorCodeOf(body) === 'VALIDATION_ERROR') return 'invalid_email';
    return 'error';
  } catch {
    return 'error';
  }
};
