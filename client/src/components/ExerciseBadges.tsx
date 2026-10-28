import type { Exercise, ExerciseCategory, ExerciseDifficulty } from '@dog-training/shared';
import { CATEGORY_LABELS, DIFFICULTY_LABELS } from '../lib/exerciseFormat';

// Etiquetas pequeñas del catálogo. El texto (no solo el color) indica siempre el significado.

const base = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium';

export const ScopeBadge = ({ scope }: { scope: Exercise['scope'] }) =>
  scope === 'global' ? (
    <span className={`${base} bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 ring-inset`}>
      Predefinido
    </span>
  ) : (
    <span className={`${base} bg-violet-50 text-violet-800 ring-1 ring-violet-200 ring-inset`}>
      Personalizado
    </span>
  );

export const CategoryBadge = ({ category }: { category: ExerciseCategory }) => (
  <span className={`${base} bg-slate-100 text-slate-700`}>{CATEGORY_LABELS[category]}</span>
);

export const DifficultyBadge = ({ difficulty }: { difficulty: ExerciseDifficulty }) => (
  <span className={`${base} border border-slate-200 bg-white text-slate-600`}>
    {DIFFICULTY_LABELS[difficulty]}
  </span>
);
