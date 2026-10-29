import { z } from 'zod';

// Turnos de entrenamiento: casa (contexto doméstico, sin hora), mañana, tarde y noche. Siempre se
// presentan en este orden. Los usan los registros de entrenamiento (trainingLogs.ts) y la planificación
// (trainingPlan.ts); viven aquí para que ninguno de los dos dependa del otro.

export const TRAINING_SHIFTS = ['casa', 'manana', 'tarde', 'noche'] as const;
export type TrainingShift = (typeof TRAINING_SHIFTS)[number];

export const TRAINING_SHIFT_LABELS: Record<TrainingShift, string> = {
  casa: 'Casa',
  manana: 'Mañana',
  tarde: 'Tarde',
  noche: 'Noche',
};

export const trainingShiftSchema = z.enum(TRAINING_SHIFTS, { error: 'El turno no es válido' });
