import {
  EXERCISE_CATEGORIES,
  EXERCISE_DIFFICULTIES,
  type Exercise,
  type ExerciseCategory,
  type ExerciseDifficulty,
} from '@dog-training/shared';

// Textos en español de las categorías y los niveles, y filtrado del catálogo.

export const CATEGORY_LABELS: Record<ExerciseCategory, string> = {
  obediencia: 'Obediencia',
  correa: 'Correa',
  soledad: 'Soledad',
  objetos: 'Objetos',
  socializacion: 'Socialización',
};

export const DIFFICULTY_LABELS: Record<ExerciseDifficulty, string> = {
  facil: 'Fácil',
  intermedio: 'Intermedio',
  avanzado: 'Avanzado',
};

export const categoryOptions = EXERCISE_CATEGORIES.map((value) => ({
  value,
  label: CATEGORY_LABELS[value],
}));
export const difficultyOptions = EXERCISE_DIFFICULTIES.map((value) => ({
  value,
  label: DIFFICULTY_LABELS[value],
}));

export interface ExerciseFilters {
  search: string;
  category: ExerciseCategory | '';
  difficulty: ExerciseDifficulty | '';
}

// Sin tildes ni mayúsculas, para que «socializacion» encuentre «Socialización».
const normalize = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();

// Busca por nombre; filtra por categoría y por nivel (el ejercicio debe tener ese nivel).
export const filterExercises = (exercises: Exercise[], filters: ExerciseFilters): Exercise[] => {
  const search = normalize(filters.search);
  return exercises.filter(
    (exercise) =>
      (search === '' || normalize(exercise.name).includes(search)) &&
      (filters.category === '' || exercise.category === filters.category) &&
      (filters.difficulty === '' ||
        exercise.levels.some((level) => level.difficulty === filters.difficulty)),
  );
};
