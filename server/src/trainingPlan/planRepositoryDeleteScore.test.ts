import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createPlanRepository } from './planRepository.js';

// Pruebas del SQL de deleteScore con una base simulada: orden de las sentencias, bloqueo de la mascota,
// orden de las comprobaciones, parámetros y alcance del DELETE. El comportamiento real, en
// planRepository.int.test.ts (no se ejecuta aquí).

const USER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PET = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const EXERCISE = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const LOG_ID = '9a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';

type Response = { rows?: unknown[]; rowCount?: number } | Error;

const CONTROL = /^(BEGIN|COMMIT|ROLLBACK)$/;

const fakePool = (responses: Response[]) => {
  const queue = [...responses];
  const statements: Array<{ text: string; values: unknown[] | undefined }> = [];
  const release = vi.fn();
  const query = vi.fn(async (text: string, values?: unknown[]) => {
    statements.push({ text, values });
    if (CONTROL.test(text)) return { rows: [], rowCount: 0 };
    const next = queue.shift() ?? { rows: [], rowCount: 0 };
    if (next instanceof Error) throw next;
    return { rows: next.rows ?? [], rowCount: next.rowCount ?? (next.rows ?? []).length };
  });
  const pool = { query, connect: vi.fn(async () => ({ query, release })) } as unknown as pg.Pool;
  return { pool, statements, release };
};

const state = (overrides: Record<string, unknown> = {}) => ({
  rows: [{ exercise_ok: true, enabled: true, in_plan: true, ...overrides }],
});

const happy = (): Response[] => [
  { rows: [{ ok: 1 }] },
  state(),
  { rows: [{ id: LOG_ID }], rowCount: 1 },
];

const remove = (pool: pg.Pool) =>
  createPlanRepository(pool).deleteScore(USER, PET, '2026-10-30', 'manana', EXERCISE);

const sqlOf = (statements: Array<{ text: string }>) =>
  statements.filter((s) => !CONTROL.test(s.text)).map((s) => s.text.replace(/\s+/g, ' '));

const wroteAnything = (statements: Array<{ text: string }>) =>
  sqlOf(statements).some((t) => /\b(DELETE|INSERT|UPDATE)\b/.test(t));

describe('planRepository.deleteScore', () => {
  it('bloquea la mascota con FOR SHARE en una sentencia previa, lee el estado y después borra', async () => {
    const { pool, statements } = fakePool(happy());
    expect(await remove(pool)).toEqual({ removed: true });

    const sql = sqlOf(statements);
    expect(sql).toHaveLength(3);
    // Mismo bloqueo que scoreExercise (coincide con el FOR UPDATE de replacePlan).
    expect(sql[0]).toMatch(/FROM pets p WHERE p\.id = \$2 AND p\.user_id = \$1 FOR SHARE OF p/);
    expect(sql[1]).toMatch(/pet_training_shifts/);
    expect(sql[1]).toMatch(/pet_plan_items/);
    // El plan es común a los cuatro turnos: se comprueba por mascota y ejercicio, sin columna shift.
    expect(sql[1]).toMatch(/i\.pet_id = \$2 AND i\.user_id = \$1 AND i\.exercise_id = \$3/);
    expect(sql[1]).not.toMatch(/\bi\.shift\b/);
    expect(sql[2]).toMatch(/^DELETE FROM training_logs WHERE /);
    // Todo dentro de una única transacción confirmada.
    expect(statements[0]?.text).toBe('BEGIN');
    expect(statements.at(-1)?.text).toBe('COMMIT');
  });

  it('el DELETE solo alcanza la puntuación de ese turno, fecha y ejercicio del usuario', async () => {
    const { pool, statements } = fakePool(happy());
    await remove(pool);
    const del = sqlOf(statements)[2] ?? '';
    expect(del).toMatch(/user_id = \$1/);
    expect(del).toMatch(/pet_id = \$2/);
    expect(del).toMatch(/exercise_id = \$3/);
    expect(del).toMatch(/trained_on = \$4::date/);
    // Igualdad con el turno (y no IS NOT DISTINCT FROM): excluye los registros sin turno y los de otros turnos.
    expect(del).toMatch(/shift = \$5/);
    expect(del).not.toMatch(/shift IS NULL|IS NOT DISTINCT FROM/);
  });

  it('parametriza todo y toma el usuario del argumento', async () => {
    const { pool, statements } = fakePool(happy());
    await remove(pool);
    const [lock, read, del] = statements.filter((s) => !CONTROL.test(s.text));
    expect(lock?.values).toEqual([USER, PET]);
    expect(read?.values).toEqual([USER, PET, EXERCISE, 'manana']);
    expect(del?.values).toEqual([USER, PET, EXERCISE, '2026-10-30', 'manana']);
    for (const s of [lock, read, del]) {
      expect(s?.text).not.toContain(PET);
      expect(s?.text).not.toContain(EXERCISE);
      expect(s?.text).not.toContain('2026-10-30');
    }
  });

  it('no toca el plan ni los turnos: solo borra de training_logs', async () => {
    const { pool, statements } = fakePool(happy());
    await remove(pool);
    const writes = sqlOf(statements).filter((t) => /\b(DELETE|INSERT|UPDATE)\b/.test(t));
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^DELETE FROM training_logs /);
  });

  it.each([
    ['exercise_not_found', { exercise_ok: false }],
    ['shift_disabled', { enabled: false }],
    ['exercise_not_in_plan', { in_plan: false }],
  ])('%s: no escribe nada', async (reason, overrides) => {
    const { pool, statements } = fakePool([{ rows: [{ ok: 1 }] }, state(overrides)]);
    expect(await remove(pool)).toEqual({ removed: false, reason });
    expect(wroteAnything(statements)).toBe(false);
    expect(statements.at(-1)?.text).toBe('COMMIT');
  });

  it('el orden de las comprobaciones es el de scoreExercise: ejercicio, turno desactivado y plan', async () => {
    const all = { exercise_ok: false, enabled: false, in_plan: false };
    const first = fakePool([{ rows: [{ ok: 1 }] }, state(all)]);
    expect(await remove(first.pool)).toEqual({ removed: false, reason: 'exercise_not_found' });

    // Un turno desactivado se informa antes que un ejercicio fuera del plan.
    const second = fakePool([{ rows: [{ ok: 1 }] }, state({ enabled: false, in_plan: false })]);
    expect(await remove(second.pool)).toEqual({ removed: false, reason: 'shift_disabled' });
  });

  it('sin puntuación en ese turno y fecha: score_not_found, tras comprobar todo lo demás', async () => {
    const { pool, statements } = fakePool([
      { rows: [{ ok: 1 }] },
      state(),
      { rows: [], rowCount: 0 },
    ]);
    expect(await remove(pool)).toEqual({ removed: false, reason: 'score_not_found' });
    expect(sqlOf(statements)).toHaveLength(3);
    expect(statements.at(-1)?.text).toBe('COMMIT');
  });

  it('una mascota ajena o inexistente: pet_not_found, sin leer ni escribir más', async () => {
    const { pool, statements } = fakePool([{ rows: [], rowCount: 0 }]);
    expect(await remove(pool)).toEqual({ removed: false, reason: 'pet_not_found' });
    expect(sqlOf(statements)).toHaveLength(1);
  });

  it('una lectura de estado vacía es un error interno, no un resultado', async () => {
    const { pool, statements } = fakePool([{ rows: [{ ok: 1 }] }, { rows: [] }]);
    await expect(remove(pool)).rejects.toThrow('No se pudo leer el estado del plan');
    expect(statements.at(-1)?.text).toBe('ROLLBACK');
  });

  it('un fallo de la base de datos revierte, libera la conexión y se propaga', async () => {
    const boom = new Error('fallo interno');
    const { pool, statements, release } = fakePool([{ rows: [{ ok: 1 }] }, state(), boom]);
    await expect(remove(pool)).rejects.toBe(boom);
    expect(statements.at(-1)?.text).toBe('ROLLBACK');
    expect(release).toHaveBeenCalled();
  });
});
