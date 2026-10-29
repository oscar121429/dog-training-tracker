import {
  TRAINING_SCORE_DESCRIPTIONS,
  type TrainingLog,
  type TrainingScore,
} from '@dog-training/shared';
import { DIFFICULTY_LABELS } from './exerciseFormat';

// Formato de las sesiones de entrenamiento para mostrarlas (español).

// `trainedOn` llega como YYYY-MM-DD (día de calendario): se formatea en UTC para no desplazar el día.
export const formatTrainedOn = (trainedOn: string): string => {
  const [year, month, day] = trainedOn.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return trainedOn;
  return new Intl.DateTimeFormat('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
};

export const scoreDescription = (score: number): string =>
  TRAINING_SCORE_DESCRIPTIONS[score as TrainingScore] ?? '';

export const formatScore = (score: number): string => `${score} de 4`;

export const formatLevel = (log: Pick<TrainingLog, 'difficulty'>): string =>
  `Nivel ${DIFFICULTY_LABELS[log.difficulty].toLowerCase()}`;

// Frase que identifica una sesión en las confirmaciones: «Luna · Sentado · 29 de octubre de 2026».
export const describeLog = (log: TrainingLog): string =>
  `${log.petName} · ${log.exerciseName} · ${formatTrainedOn(log.trainedOn)}`;
