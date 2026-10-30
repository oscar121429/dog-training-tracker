import { MAX_PLAN_EXERCISES_PER_SHIFT } from '@dog-training/shared';
import type { z } from 'zod';

// Distingue el exceso de ejercicios por turno del resto de errores de validación del plan, sin tocar
// el contrato compartido: `trainingPlanInputSchema` limita cada lista con `.max(30)`, y Zod lo informa
// como `too_big` de un array en `shifts.<n>.exerciseIds`.
//
// Es un límite de negocio (409 PLAN_LIMIT_REACHED), no un error de formato (400), así que solo cuenta
// si TODOS los problemas son de ese tipo. Cualquier otro problema en el cuerpo (un turno desconocido,
// un campo no permitido, un estado que no es booleano...) hace que sea un error de validación normal.
// Nota: cuando un turno supera el máximo, Zod no sigue evaluando las comprobaciones de esa lista (por
// ejemplo, los duplicados), de modo que esas se detectarán al reenviar con el tamaño correcto.
export const isPlanLimitExceeded = (issues: readonly z.core.$ZodIssue[]): boolean =>
  issues.length > 0 &&
  issues.every(
    (issue) =>
      issue.code === 'too_big' &&
      issue.origin === 'array' &&
      Number(issue.maximum) === MAX_PLAN_EXERCISES_PER_SHIFT &&
      issue.path.length === 3 &&
      issue.path[0] === 'shifts' &&
      typeof issue.path[1] === 'number' &&
      issue.path[2] === 'exerciseIds',
  );
