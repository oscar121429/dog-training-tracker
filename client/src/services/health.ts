import { healthResponseSchema, type HealthResponse } from '@dog-training/shared';

export const fetchHealth = async (): Promise<HealthResponse> => {
  const response = await fetch('/api/health');
  // 503 también trae un cuerpo válido (database: "down").
  return healthResponseSchema.parse(await response.json());
};
