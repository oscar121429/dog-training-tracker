import { describe, expect, it } from 'vitest';
import {
  EXERCISE_CRITERIA_MAX_LENGTH,
  EXERCISE_INSTRUCTIONS_MAX_LENGTH,
  EXERCISE_NAME_MAX_LENGTH,
  exerciseInputSchema,
  exerciseListResponseSchema,
  exerciseSchema,
} from './exercises.js';

const level = (difficulty = 'facil') => ({
  difficulty,
  instructions: 'Premia cada vez que se siente.',
  successCriteria: 'Se sienta en 4 de 5 intentos.',
});
const valid = () => ({
  name: 'Tumbado',
  category: 'obediencia',
  description: 'Que se tumbe a la orden.',
  levels: [level('facil')],
});

const parse = (input: unknown) => exerciseInputSchema.safeParse(input);
const messages = (input: unknown): string[] => {
  const result = parse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

describe('exerciseInputSchema', () => {
  it('acepta un ejercicio con un nivel y normaliza la descripción ausente a null', () => {
    expect(parse({ ...valid(), description: undefined })).toMatchObject({
      success: true,
      data: { name: 'Tumbado', category: 'obediencia', description: null },
    });
  });

  it('recorta los textos y trata una descripción vacía como sin valor', () => {
    const result = parse({
      ...valid(),
      name: '  Tumbado  ',
      description: '   ',
      levels: [{ ...level(), instructions: '  Paso a paso  ', successCriteria: ' Lo logra ' }],
    });
    expect(result).toMatchObject({
      success: true,
      data: {
        name: 'Tumbado',
        description: null,
        levels: [{ instructions: 'Paso a paso', successCriteria: 'Lo logra' }],
      },
    });
  });

  it('ordena los niveles de fácil a avanzado', () => {
    const result = parse({
      ...valid(),
      levels: [level('avanzado'), level('facil'), level('intermedio')],
    });
    expect(result.success && result.data.levels.map((l) => l.difficulty)).toEqual([
      'facil',
      'intermedio',
      'avanzado',
    ]);
  });

  it('exige nombre y limita su longitud', () => {
    expect(messages({ ...valid(), name: '   ' })).toContain('El nombre es obligatorio');
    expect(messages({ ...valid(), name: undefined })).toContain('El nombre es obligatorio');
    expect(parse({ ...valid(), name: 'a'.repeat(EXERCISE_NAME_MAX_LENGTH) }).success).toBe(true);
    expect(parse({ ...valid(), name: 'a'.repeat(EXERCISE_NAME_MAX_LENGTH + 1) }).success).toBe(
      false,
    );
  });

  it('solo admite las cinco categorías', () => {
    for (const category of ['obediencia', 'correa', 'soledad', 'objetos', 'socializacion']) {
      expect(parse({ ...valid(), category }).success).toBe(true);
    }
    expect(messages({ ...valid(), category: 'agilidad' })).toContain('La categoría no es válida');
    expect(parse({ ...valid(), category: undefined }).success).toBe(false);
  });

  it('exige de uno a tres niveles, sin dificultades repetidas', () => {
    expect(messages({ ...valid(), levels: [] })).toContain('Añade al menos un nivel');
    expect(parse({ ...valid(), levels: undefined }).success).toBe(false);
    expect(
      parse({ ...valid(), levels: [level('facil'), level('intermedio'), level('avanzado')] })
        .success,
    ).toBe(true);
    expect(parse({ ...valid(), levels: Array.from({ length: 4 }, () => level()) }).success).toBe(
      false,
    );
    expect(messages({ ...valid(), levels: [level('facil'), level('facil')] })).toContain(
      'No puede haber dos niveles con la misma dificultad',
    );
  });

  it('valida cada nivel: dificultad, instrucciones y criterio de éxito obligatorios y acotados', () => {
    expect(parse({ ...valid(), levels: [level('experto')] }).success).toBe(false);
    expect(messages({ ...valid(), levels: [{ ...level(), instructions: '  ' }] })).toContain(
      'Las instrucciones son obligatorias',
    );
    expect(messages({ ...valid(), levels: [{ ...level(), successCriteria: '' }] })).toContain(
      'El criterio de éxito es obligatorio',
    );
    expect(
      parse({
        ...valid(),
        levels: [{ ...level(), instructions: 'x'.repeat(EXERCISE_INSTRUCTIONS_MAX_LENGTH) }],
      }).success,
    ).toBe(true);
    expect(
      parse({
        ...valid(),
        levels: [{ ...level(), instructions: 'x'.repeat(EXERCISE_INSTRUCTIONS_MAX_LENGTH + 1) }],
      }).success,
    ).toBe(false);
    expect(
      parse({
        ...valid(),
        levels: [{ ...level(), successCriteria: 'x'.repeat(EXERCISE_CRITERIA_MAX_LENGTH + 1) }],
      }).success,
    ).toBe(false);
  });

  it('rechaza campos desconocidos: propietario, scope, slug o identificadores', () => {
    for (const extra of [
      { userId: 'u' },
      { user_id: 'u' },
      { scope: 'global' },
      { slug: 'sentado' },
      { id: 'x' },
    ]) {
      expect(parse({ ...valid(), ...extra }).success).toBe(false);
    }
    expect(parse({ ...valid(), levels: [{ ...level(), id: 'x' }] }).success).toBe(false);
  });
});

describe('respuestas de ejercicios', () => {
  const exercise = {
    id: '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10',
    scope: 'global',
    name: 'Sentado',
    category: 'obediencia',
    description: null,
    levels: [
      {
        id: '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
        difficulty: 'facil',
        instructions: 'Premia.',
        successCriteria: 'Lo logra.',
      },
    ],
    createdAt: '2026-10-28T10:00:00.000Z',
    updatedAt: '2026-10-28T10:00:00.000Z',
  };

  it('valida el ejercicio y la lista', () => {
    expect(exerciseSchema.safeParse(exercise).success).toBe(true);
    expect(exerciseListResponseSchema.safeParse({ exercises: [exercise] }).success).toBe(true);
  });

  it('no admite el propietario ni el slug, ni un ejercicio sin niveles', () => {
    expect(exerciseSchema.safeParse({ ...exercise, userId: 'x' }).success).toBe(false);
    expect(exerciseSchema.safeParse({ ...exercise, slug: 'sentado' }).success).toBe(false);
    expect(exerciseSchema.safeParse({ ...exercise, levels: [] }).success).toBe(false);
    expect(exerciseSchema.safeParse({ ...exercise, scope: 'otro' }).success).toBe(false);
  });
});
