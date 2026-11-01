import {
  trainingLogListResponseSchema,
  trainingLogResponseSchema,
  type TrainingLog,
  type TrainingLogInput,
  type TrainingShift,
} from '@dog-training/shared';
import { apiCall, type ApiOutcome } from './api';

// Cliente de la API de sesiones de entrenamiento (ver api.ts). El usuario sale de la sesión: nunca se
// envía un userId, y el ejercicio se deriva del nivel en el servidor.

export interface TrainingLogFilters {
  petId?: string;
  exerciseId?: string;
  // Solo registros de ese turno; sin él se listan todos, también los que no tienen turno.
  shift?: TrainingShift;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

export interface TrainingLogPage {
  trainingLogs: TrainingLog[];
  nextCursor: string | null;
}

const call = <T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { csrfToken?: string; body?: unknown; parse: (body: unknown) => T | undefined },
): Promise<ApiOutcome<T>> => apiCall(method, path, options);

const parseTrainingLog = (body: unknown): TrainingLog | undefined => {
  const parsed = trainingLogResponseSchema.safeParse(body);
  return parsed.success ? parsed.data.trainingLog : undefined;
};

const logPath = (logId: string): string => `/api/training-logs/${encodeURIComponent(logId)}`;

export const listTrainingLogs = (
  filters: TrainingLogFilters = {},
): Promise<ApiOutcome<TrainingLogPage>> => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const query = params.toString();
  return call('GET', query === '' ? '/api/training-logs' : `/api/training-logs?${query}`, {
    parse: (body) => {
      const parsed = trainingLogListResponseSchema.safeParse(body);
      return parsed.success ? parsed.data : undefined;
    },
  });
};

export const getTrainingLog = (logId: string): Promise<ApiOutcome<TrainingLog>> =>
  call('GET', logPath(logId), { parse: parseTrainingLog });

export const createTrainingLog = (
  csrfToken: string,
  input: TrainingLogInput,
): Promise<ApiOutcome<TrainingLog>> =>
  call('POST', '/api/training-logs', { csrfToken, body: input, parse: parseTrainingLog });

export const updateTrainingLog = (
  csrfToken: string,
  logId: string,
  input: TrainingLogInput,
): Promise<ApiOutcome<TrainingLog>> =>
  call('PUT', logPath(logId), { csrfToken, body: input, parse: parseTrainingLog });

export const deleteTrainingLog = (csrfToken: string, logId: string): Promise<ApiOutcome<null>> =>
  call('DELETE', logPath(logId), { csrfToken, parse: () => null });
