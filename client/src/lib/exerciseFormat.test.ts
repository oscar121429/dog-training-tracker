import type { Exercise } from '@dog-training/shared';
import { describe, expect, it } from 'vitest';
import { filterExercises } from './exerciseFormat';

const make = (
  name: string,
  category: Exercise['category'],
  difficulties: Exercise['levels'][number]['difficulty'][],
): Exercise => ({
  id: name,
  scope: 'global',
  name,
  category,
  description: null,
  levels: difficulties.map((difficulty) => ({
    id: `${name}-${difficulty}`,
    difficulty,
    instructions: 'i',
    successCriteria: 'c',
  })),
  createdAt: '2026-10-28T10:00:00.000Z',
  updatedAt: '2026-10-28T10:00:00.000Z',
});

const EXERCISES = [
  make('Sentado', 'obediencia', ['facil', 'intermedio', 'avanzado']),
  make('Habituación a personas', 'socializacion', ['facil', 'intermedio']),
  make('Cambiar de dirección', 'correa', ['avanzado']),
];
const none = { search: '', category: '', difficulty: '' } as const;
const names = (filters: Parameters<typeof filterExercises>[1]) =>
  filterExercises(EXERCISES, filters).map((exercise) => exercise.name);

describe('filterExercises', () => {
  it('sin filtros devuelve todo', () => {
    expect(names(none)).toHaveLength(3);
  });

  it('busca por nombre sin distinguir mayúsculas ni tildes', () => {
    expect(names({ ...none, search: 'sent' })).toEqual(['Sentado']);
    expect(names({ ...none, search: 'HABITUACION' })).toEqual(['Habituación a personas']);
    expect(names({ ...none, search: 'direccion' })).toEqual(['Cambiar de dirección']);
    expect(names({ ...none, search: '  sentado  ' })).toEqual(['Sentado']);
    expect(names({ ...none, search: 'inexistente' })).toEqual([]);
  });

  it('filtra por categoría', () => {
    expect(names({ ...none, category: 'correa' })).toEqual(['Cambiar de dirección']);
    expect(names({ ...none, category: 'soledad' })).toEqual([]);
  });

  it('filtra por dificultad: el ejercicio debe tener ese nivel', () => {
    expect(names({ ...none, difficulty: 'avanzado' })).toEqual(['Sentado', 'Cambiar de dirección']);
    expect(names({ ...none, difficulty: 'intermedio' })).toEqual([
      'Sentado',
      'Habituación a personas',
    ]);
  });

  it('combina los filtros', () => {
    expect(names({ search: 'a', category: 'socializacion', difficulty: 'facil' })).toEqual([
      'Habituación a personas',
    ]);
    expect(names({ search: 'sentado', category: 'correa', difficulty: '' })).toEqual([]);
  });
});
