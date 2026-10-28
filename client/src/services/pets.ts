import {
  API_ERROR_CODES,
  apiErrorResponseSchema,
  petListResponseSchema,
  petResponseSchema,
  type Pet,
  type PetInput,
} from '@dog-training/shared';

// Cliente de la API de mascotas. Cada operación devuelve un resultado tipado, sin exponer detalles del
// servidor. El usuario sale siempre de la sesión (cookie HttpOnly): el cliente nunca envía un userId.

export type FieldErrors = Partial<Record<string, string>>;

export type PetsOutcome<T> =
  | { kind: 'ok'; data: T }
  // Sin sesión válida (401) o con un token CSRF que ya no corresponde a la sesión (403): hay que
  // volver a comprobar la sesión.
  | { kind: 'unauthenticated' }
  // Inexistente o de otra persona (indistinguibles).
  | { kind: 'not_found' }
  | { kind: 'validation'; fieldErrors: FieldErrors }
  | { kind: 'limit' }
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

const call = async <T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: {
    csrfToken?: string;
    body?: unknown;
    parse: (body: unknown) => T | undefined;
  },
): Promise<PetsOutcome<T>> => {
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
    if (response.status === 409 && code === API_ERROR_CODES.petLimitReached) {
      return { kind: 'limit' };
    }
    return { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
};

const parsePet = (body: unknown): Pet | undefined => {
  const parsed = petResponseSchema.safeParse(body);
  return parsed.success ? parsed.data.pet : undefined;
};

const petPath = (petId: string): string => `/api/pets/${encodeURIComponent(petId)}`;

export const listPets = (): Promise<PetsOutcome<Pet[]>> =>
  call('GET', '/api/pets', {
    parse: (body) => {
      const parsed = petListResponseSchema.safeParse(body);
      return parsed.success ? parsed.data.pets : undefined;
    },
  });

export const getPet = (petId: string): Promise<PetsOutcome<Pet>> =>
  call('GET', petPath(petId), { parse: parsePet });

export const createPet = (csrfToken: string, input: PetInput): Promise<PetsOutcome<Pet>> =>
  call('POST', '/api/pets', { csrfToken, body: input, parse: parsePet });

export const updatePet = (
  csrfToken: string,
  petId: string,
  input: PetInput,
): Promise<PetsOutcome<Pet>> =>
  call('PUT', petPath(petId), { csrfToken, body: input, parse: parsePet });

export const deletePet = (csrfToken: string, petId: string): Promise<PetsOutcome<null>> =>
  call('DELETE', petPath(petId), { csrfToken, parse: () => null });
