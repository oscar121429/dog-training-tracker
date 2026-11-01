import {
  API_ERROR_CODES,
  trainingPlanResponseSchema,
  type TrainingPlan,
  type TrainingPlanInput,
} from '@dog-training/shared';
import { apiCall, type ApiOutcome } from './api';

// Cliente de la API del plan de entrenamiento de una mascota (ver api.ts). El usuario sale de la
// sesión: nunca se envía un userId. «No encontrado» cubre la mascota (o un ejercicio del plan) que no
// existe o no es del usuario.

// Códigos de conflicto (409) que distingue el guardado del plan.
export type ReplacePlanConflict = typeof API_ERROR_CODES.planLimitReached;

const parsePlan = (body: unknown): TrainingPlan | undefined => {
  const parsed = trainingPlanResponseSchema.safeParse(body);
  return parsed.success ? parsed.data.plan : undefined;
};

const planPath = (petId: string): string => `/api/pets/${encodeURIComponent(petId)}/plan`;

export const getPlan = (petId: string): Promise<ApiOutcome<TrainingPlan>> =>
  apiCall('GET', planPath(petId), { parse: parsePlan });

// Sustituye el plan completo (los cuatro turnos, su estado y sus ejercicios en orden).
export const replacePlan = (
  csrfToken: string,
  petId: string,
  data: TrainingPlanInput,
): Promise<ApiOutcome<TrainingPlan, ReplacePlanConflict>> =>
  apiCall('PUT', planPath(petId), {
    csrfToken,
    body: data,
    conflictCodes: [API_ERROR_CODES.planLimitReached],
    parse: parsePlan,
  });
