import { API_ERROR_CODES, apiErrorResponseSchema } from '@dog-training/shared';

// Cliente genérico de la API privada. Cada operación devuelve un resultado tipado, sin exponer detalles
// del servidor. El usuario sale siempre de la sesión (cookie HttpOnly): el cliente nunca envía un userId.

export type FieldErrors = Partial<Record<string, string>>;

// `C` son los códigos de conflicto (409) que una operación concreta sabe distinguir (ver `conflictCodes`).
// Sin ellos es `never`: el resultado es el de siempre y ninguna pantalla existente cambia.
export type ApiOutcome<T, C extends string = never> =
  | { kind: 'ok'; data: T }
  // Sin sesión válida (401) o con un token CSRF que ya no corresponde a la sesión (403): hay que
  // volver a comprobar la sesión.
  | { kind: 'unauthenticated' }
  // Inexistente o de otra persona (indistinguibles).
  | { kind: 'not_found' }
  | { kind: 'validation'; fieldErrors: FieldErrors }
  // Se alcanzó el límite de elementos por usuario (409).
  | { kind: 'limit' }
  // Conflicto de integridad (409) propio del recurso, p. ej. un ejercicio con sesiones registradas.
  | { kind: 'conflict' }
  // Conflicto (409) con un código concreto de la operación, p. ej. un turno desactivado.
  | { kind: 'conflict_code'; code: C }
  | { kind: 'error' };

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const fieldErrorsOf = (body: unknown): FieldErrors => {
  const parsed = apiErrorResponseSchema.safeParse(body);
  const fieldErrors: FieldErrors = {};
  if (!parsed.success) return fieldErrors;
  for (const detail of parsed.data.error.details ?? []) {
    if (detail.path !== '' && fieldErrors[detail.path] === undefined) {
      fieldErrors[detail.path] = detail.message;
    }
  }
  return fieldErrors;
};

export const apiCall = async <T, C extends string = never>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: {
    csrfToken?: string;
    body?: unknown;
    // Código de error 409 que significa "límite alcanzado" en este recurso (si lo tiene).
    limitCode?: string | undefined;
    // Código de error 409 que significa "conflicto de integridad" en este recurso (si lo tiene).
    conflictCode?: string | undefined;
    // Códigos 409 que la operación distingue: el resultado lleva el código concreto (`conflict_code`).
    // Un 409 con otro código sigue siendo un error genérico.
    conflictCodes?: readonly C[] | undefined;
    parse: (body: unknown) => T | undefined;
  },
): Promise<ApiOutcome<T, C>> => {
  try {
    const headers: Record<string, string> = {};
    if (options.csrfToken !== undefined) headers['X-CSRF-Token'] = options.csrfToken;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'same-origin',
    });

    if (response.status === 401 || response.status === 403) return { kind: 'unauthenticated' };
    if (response.status === 404) return { kind: 'not_found' };

    const body = response.status === 204 ? null : await readJson(response);
    if (response.ok) {
      const data = options.parse(body);
      return data === undefined ? { kind: 'error' } : { kind: 'ok', data };
    }
    const code = apiErrorResponseSchema.safeParse(body).data?.error.code;
    if (response.status === 400 && code === API_ERROR_CODES.validationError) {
      return { kind: 'validation', fieldErrors: fieldErrorsOf(body) };
    }
    if (response.status === 409 && code !== undefined) {
      if (code === options.limitCode) return { kind: 'limit' };
      if (code === options.conflictCode) return { kind: 'conflict' };
      const known = options.conflictCodes?.find((candidate) => candidate === code);
      if (known !== undefined) return { kind: 'conflict_code', code: known };
    }
    return { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
};
