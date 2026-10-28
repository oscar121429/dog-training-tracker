import { z } from 'zod';
import { countCharacters, optionalText } from './text.js';

// Catálogo de ejercicios (Fase 3). Los mismos esquemas validan el formulario del cliente y la API.
//
// Un ejercicio (p. ej. «Sentado») tiene de uno a tres NIVELES (fácil, intermedio, avanzado), cada uno
// con sus instrucciones y su criterio de éxito. Los predefinidos son globales (`scope: 'global'`, de
// solo lectura); los personalizados pertenecen a una persona (`scope: 'custom'`). Los niveles son
// independientes: superar uno no implica dominar el ejercicio en todos los contextos, así que no hay
// ningún indicador de «dominado». En la Fase 4 las sesiones de entrenamiento se asociarán a una mascota
// y a un nivel concreto (exercise_levels.id).

export const EXERCISE_CATEGORIES = [
  'obediencia',
  'correa',
  'soledad',
  'objetos',
  'socializacion',
] as const;
export const EXERCISE_DIFFICULTIES = ['facil', 'intermedio', 'avanzado'] as const;
export const EXERCISE_SCOPES = ['global', 'custom'] as const;

export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];
export type ExerciseDifficulty = (typeof EXERCISE_DIFFICULTIES)[number];

export const EXERCISE_NAME_MAX_LENGTH = 80;
export const EXERCISE_DESCRIPTION_MAX_LENGTH = 1000;
export const EXERCISE_INSTRUCTIONS_MAX_LENGTH = 2000;
export const EXERCISE_CRITERIA_MAX_LENGTH = 500;
export const MAX_CUSTOM_EXERCISES_PER_USER = 100;

const difficultyOrder = (difficulty: ExerciseDifficulty): number =>
  EXERCISE_DIFFICULTIES.indexOf(difficulty);

const requiredText = (required: string, max: number, tooLong: string) =>
  z
    .string({ error: required })
    .trim()
    .min(1, { error: required })
    .refine((value) => countCharacters(value) <= max, { error: tooLong });

export const exerciseLevelInputSchema = z.strictObject({
  difficulty: z.enum(EXERCISE_DIFFICULTIES, { error: 'El nivel de dificultad no es válido' }),
  instructions: requiredText(
    'Las instrucciones son obligatorias',
    EXERCISE_INSTRUCTIONS_MAX_LENGTH,
    `Las instrucciones no pueden superar los ${EXERCISE_INSTRUCTIONS_MAX_LENGTH} caracteres`,
  ),
  successCriteria: requiredText(
    'El criterio de éxito es obligatorio',
    EXERCISE_CRITERIA_MAX_LENGTH,
    `El criterio de éxito no puede superar los ${EXERCISE_CRITERIA_MAX_LENGTH} caracteres`,
  ),
});

// Datos editables de un ejercicio personalizado. Objeto estricto: se rechaza cualquier campo
// desconocido (p. ej. un userId, un slug o un scope enviados por el cliente). Los niveles se devuelven
// ordenados de fácil a avanzado.
export const exerciseInputSchema = z.strictObject({
  name: requiredText(
    'El nombre es obligatorio',
    EXERCISE_NAME_MAX_LENGTH,
    `El nombre no puede superar los ${EXERCISE_NAME_MAX_LENGTH} caracteres`,
  ),
  category: z.enum(EXERCISE_CATEGORIES, { error: 'La categoría no es válida' }),
  description: optionalText(
    EXERCISE_DESCRIPTION_MAX_LENGTH,
    `La descripción no puede superar los ${EXERCISE_DESCRIPTION_MAX_LENGTH} caracteres`,
  ),
  levels: z
    .array(exerciseLevelInputSchema, { error: 'Los niveles no son válidos' })
    .min(1, { error: 'Añade al menos un nivel' })
    .max(EXERCISE_DIFFICULTIES.length, { error: 'Hay demasiados niveles' })
    .refine((levels) => new Set(levels.map((level) => level.difficulty)).size === levels.length, {
      error: 'No puede haber dos niveles con la misma dificultad',
    })
    .transform((levels) =>
      [...levels].sort((a, b) => difficultyOrder(a.difficulty) - difficultyOrder(b.difficulty)),
    ),
});

export type ExerciseLevelInput = z.input<typeof exerciseLevelInputSchema>;
export type ExerciseInput = z.input<typeof exerciseInputSchema>;
export type ExerciseData = z.output<typeof exerciseInputSchema>;

// Respuestas de la API. Nunca incluyen el propietario ni el slug interno.
export const exerciseLevelSchema = z.strictObject({
  id: z.uuid(),
  difficulty: z.enum(EXERCISE_DIFFICULTIES),
  instructions: z.string().min(1),
  successCriteria: z.string().min(1),
});

export const exerciseSchema = z.strictObject({
  id: z.uuid(),
  scope: z.enum(EXERCISE_SCOPES),
  name: z.string().min(1),
  category: z.enum(EXERCISE_CATEGORIES),
  description: z.string().nullable(),
  levels: z.array(exerciseLevelSchema).min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const exerciseResponseSchema = z.strictObject({ exercise: exerciseSchema });
export const exerciseListResponseSchema = z.strictObject({ exercises: z.array(exerciseSchema) });

export type ExerciseLevel = z.infer<typeof exerciseLevelSchema>;
export type Exercise = z.infer<typeof exerciseSchema>;
export type ExerciseResponse = z.infer<typeof exerciseResponseSchema>;
export type ExerciseListResponse = z.infer<typeof exerciseListResponseSchema>;
