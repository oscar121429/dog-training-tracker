import {
  API_ERROR_CODES,
  authSessionResponseSchema,
  registerResponseSchema,
  resendVerificationResponseSchema,
  verifyEmailResponseSchema,
  type AuthSessionResponse,
  type LoginRequestInput,
  type RegisterRequestInput,
} from '@dog-training/shared';

// Resultado de cada operación, sin exponer detalles del servidor ni del error.
export type VerifyEmailOutcome = 'verified' | 'invalid' | 'rate_limited' | 'error';
export type ResendOutcome = 'accepted' | 'rate_limited' | 'invalid_email' | 'error';

export type RegisterOutcome =
  | { kind: 'created'; email: string; emailSent: boolean }
  | { kind: 'password_too_common' }
  // Correo ya registrado (409). La interfaz no debe confirmarlo: mensaje genérico.
  | { kind: 'unavailable' }
  | { kind: 'validation' }
  // Registro cerrado por la configuración del servidor (403 REGISTRATION_CLOSED).
  | { kind: 'registration_closed' }
  | { kind: 'rate_limited' }
  | { kind: 'error' };

export type LoginOutcome =
  | { kind: 'ok'; session: AuthSessionResponse }
  | { kind: 'invalid_credentials' }
  | { kind: 'email_not_verified' }
  | { kind: 'validation' }
  | { kind: 'rate_limited' }
  | { kind: 'error' };

export type SessionOutcome =
  | { kind: 'authenticated'; session: AuthSessionResponse }
  | { kind: 'anonymous' }
  | { kind: 'error' };

// 'done' incluye 401: si la sesión ya no existe, la persona ya está desconectada.
export type LogoutOutcome = 'done' | 'error';

const postJson = async (
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> =>
  fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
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

// Crea la cuenta. NO inicia sesión: la cuenta queda pendiente de verificar el correo.
export const register = async (input: RegisterRequestInput): Promise<RegisterOutcome> => {
  try {
    const response = await postJson('/api/auth/register', input);
    const body = await readJson(response);
    if (response.status === 201) {
      const parsed = registerResponseSchema.safeParse(body);
      return parsed.success
        ? { kind: 'created', email: parsed.data.user.email, emailSent: parsed.data.emailSent }
        : { kind: 'error' };
    }
    if (response.status === 429) return { kind: 'rate_limited' };
    const code = errorCodeOf(body);
    if (code === API_ERROR_CODES.emailTaken) return { kind: 'unavailable' };
    if (code === API_ERROR_CODES.passwordTooCommon) return { kind: 'password_too_common' };
    if (code === API_ERROR_CODES.registrationClosed) return { kind: 'registration_closed' };
    if (code === API_ERROR_CODES.validationError) return { kind: 'validation' };
    return { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
};

// Inicia sesión. La cookie HttpOnly la gestiona el navegador; el token CSRF llega en el cuerpo y
// solo debe guardarse en memoria.
export const login = async (input: LoginRequestInput): Promise<LoginOutcome> => {
  try {
    const response = await postJson('/api/auth/login', input);
    const body = await readJson(response);
    if (response.status === 200) {
      const parsed = authSessionResponseSchema.safeParse(body);
      return parsed.success ? { kind: 'ok', session: parsed.data } : { kind: 'error' };
    }
    if (response.status === 429) return { kind: 'rate_limited' };
    const code = errorCodeOf(body);
    if (code === API_ERROR_CODES.invalidCredentials) return { kind: 'invalid_credentials' };
    if (code === API_ERROR_CODES.emailNotVerified) return { kind: 'email_not_verified' };
    if (code === API_ERROR_CODES.validationError) return { kind: 'validation' };
    return { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
};

// Consulta la sesión actual (método seguro, sin CSRF). 401 = sin sesión válida.
export const fetchSession = async (signal?: AbortSignal): Promise<SessionOutcome> => {
  try {
    const response = await fetch('/api/auth/session', { credentials: 'same-origin', signal });
    if (response.status === 401) return { kind: 'anonymous' };
    if (!response.ok) return { kind: 'error' };
    const parsed = authSessionResponseSchema.safeParse(await readJson(response));
    return parsed.success ? { kind: 'authenticated', session: parsed.data } : { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
};

// Cierra la sesión: operación autenticada que cambia estado, así que lleva X-CSRF-Token.
export const logout = async (csrfToken: string): Promise<LogoutOutcome> => {
  try {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'X-CSRF-Token': csrfToken },
      credentials: 'same-origin',
    });
    return response.status === 204 || response.status === 401 ? 'done' : 'error';
  } catch {
    return 'error';
  }
};
