import { trainingStatsResponseSchema, type TrainingStats } from '@dog-training/shared';
import { apiCall, type ApiOutcome } from './api';

// Cliente de las estadísticas de una mascota (ver api.ts). Solo lectura. El usuario sale de la sesión:
// nunca se envía un userId. Un cuerpo que no cumple el esquema es un error, no datos.

export interface PetStatsParams {
  from: string;
  to: string;
  // Sin ejercicio: media diaria de toda la mascota.
  exerciseId?: string | undefined;
}

export const getPetStats = (
  petId: string,
  params: PetStatsParams,
): Promise<ApiOutcome<TrainingStats>> => {
  const query = new URLSearchParams({ from: params.from, to: params.to });
  if (params.exerciseId !== undefined) query.set('exerciseId', params.exerciseId);
  return apiCall('GET', `/api/pets/${encodeURIComponent(petId)}/stats?${query.toString()}`, {
    parse: (body) => {
      const parsed = trainingStatsResponseSchema.safeParse(body);
      return parsed.success ? parsed.data.stats : undefined;
    },
  });
};
