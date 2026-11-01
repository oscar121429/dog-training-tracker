import { MAX_PLAN_EXERCISES } from '@dog-training/shared';
import type { z } from 'zod';

// Distingue el exceso de ejercicios del plan del resto de errores de validación, sin tocar el contrato
// compartido: `trainingPlanInputSchema` limita la lista común `exerciseIds` con `.max(30)`, y Zod lo
// informa como `too_big` de un array en `exerciseIds`.
//
// Es un límite de negocio (409 PLAN_LIMIT_REACHED), no un error de formato (400), así que solo cuenta
// si TODOS los problemas son de ese tipo. Cualquier otro problema en el cuerpo (un turno desconocido,
// un campo no permitido, un estado que no es booleano...) hace que sea un error de validación normal.
// Nota: cuando la lista supera el máximo, Zod no sigue evaluando las comprobaciones de esa lista (por
// ejemplo, los duplicados), de modo que esas se detectarán al reenviar con el tamaño correcto.
export const isPlanLimitExceeded = (issues: readonly z.core.$ZodIssue[]): boolean =>
  issues.length > 0 &&
  issues.every(
    (issue) =>
      issue.code === 'too_big' &&
      issue.origin === 'array' &&
      Number(issue.maximum) === MAX_PLAN_EXERCISES &&
      issue.path.length === 1 &&
      issue.path[0] === 'exerciseIds',
  );
