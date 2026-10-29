import {
  API_ERROR_CODES,
  exerciseListResponseSchema,
  exerciseResponseSchema,
  type Exercise,
  type ExerciseInput,
} from '@dog-training/shared';
import { apiCall, type ApiOutcome } from './api';

// Cliente de la API del catálogo de ejercicios (ver api.ts). Los predefinidos son de solo lectura:
// el servidor solo permite crear, editar y eliminar los personalizados propios.

const call = <T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { csrfToken?: string; body?: unknown; parse: (body: unknown) => T | undefined },
): Promise<ApiOutcome<T>> =>
  apiCall(method, path, {
    ...options,
    limitCode: API_ERROR_CODES.exerciseLimitReached,
    // Ejercicio o nivel con sesiones de entrenamiento: no se puede eliminar ni quitar.
    conflictCode: API_ERROR_CODES.exerciseInUse,
  });

const parseExercise = (body: unknown): Exercise | undefined => {
  const parsed = exerciseResponseSchema.safeParse(body);
  return parsed.success ? parsed.data.exercise : undefined;
};

const exercisePath = (exerciseId: string): string =>
  `/api/exercises/${encodeURIComponent(exerciseId)}`;

export const listExercises = (): Promise<ApiOutcome<Exercise[]>> =>
  call('GET', '/api/exercises', {
    parse: (body) => {
      const parsed = exerciseListResponseSchema.safeParse(body);
      return parsed.success ? parsed.data.exercises : undefined;
    },
  });

export const getExercise = (exerciseId: string): Promise<ApiOutcome<Exercise>> =>
  call('GET', exercisePath(exerciseId), { parse: parseExercise });

export const createExercise = (
  csrfToken: string,
  input: ExerciseInput,
): Promise<ApiOutcome<Exercise>> =>
  call('POST', '/api/exercises', { csrfToken, body: input, parse: parseExercise });

export const updateExercise = (
  csrfToken: string,
  exerciseId: string,
  input: ExerciseInput,
): Promise<ApiOutcome<Exercise>> =>
  call('PUT', exercisePath(exerciseId), { csrfToken, body: input, parse: parseExercise });

export const deleteExercise = (csrfToken: string, exerciseId: string): Promise<ApiOutcome<null>> =>
  call('DELETE', exercisePath(exerciseId), { csrfToken, parse: () => null });
