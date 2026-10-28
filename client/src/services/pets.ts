import {
  API_ERROR_CODES,
  petListResponseSchema,
  petResponseSchema,
  type Pet,
  type PetInput,
} from '@dog-training/shared';
import { apiCall, type ApiOutcome, type FieldErrors } from './api';

// Cliente de la API de mascotas (ver api.ts).

export type { FieldErrors };
export type PetsOutcome<T> = ApiOutcome<T>;

const call = <T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { csrfToken?: string; body?: unknown; parse: (body: unknown) => T | undefined },
): Promise<PetsOutcome<T>> =>
  apiCall(method, path, { ...options, limitCode: API_ERROR_CODES.petLimitReached });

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
