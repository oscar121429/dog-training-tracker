import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createPlanRepository } from './planRepository.js';

// Pruebas del SQL de scoreExercise con una base simulada: orden de las sentencias, bloqueo de la mascota,
// parámetros y árbitro parcial del upsert. El comportamiento real, en planRepository.int.test.ts.

const USER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PET = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const EXERCISE = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const LEVEL = '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const LOG_ID = '9a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const DATA = { levelId: LEVEL, score: 3, notes: 'Bien' };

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
  rows: [
    { exercise_ok: true, level_exercise_id: EXERCISE, enabled: true, in_plan: true, ...overrides },
  ],
});

const storedRow = {
  id: LOG_ID,
  pet_id: PET,
  pet_name: 'Luna',
  exercise_id: EXERCISE,
  exercise_name: 'Sentado',
  level_id: LEVEL,
  difficulty: 'facil',
  shift: 'manana',
  trained_on: '2026-10-30',
  score: 3,
  notes: 'Bien',
  created_at: new Date('2026-10-30T10:00:00.000Z'),
  updated_at: new Date('2026-10-30T10:00:00.000Z'),
  cursor_created_at: '2026-10-30T10:00:00.000000Z',
};

const happy = (): Response[] => [
  { rows: [{ ok: 1 }] },
  state(),
  { rows: [{ id: LOG_ID }] },
  { rows: [storedRow] },
];

const score = (pool: pg.Pool) =>
  createPlanRepository(pool).scoreExercise(USER, PET, '2026-10-30', 'manana', EXERCISE, DATA);

const sqlOf = (statements: Array<{ text: string }>) =>
  statements.filter((s) => !CONTROL.test(s.text)).map((s) => s.text.replace(/\s+/g, ' '));

describe('planRepository.scoreExercise', () => {
  it('bloquea la mascota con FOR SHARE en una sentencia previa y después lee el estado y escribe', async () => {
    const { pool, statements } = fakePool(happy());
    expect((await score(pool)).scored).toBe(true);

    const sql = sqlOf(statements);
    expect(sql).toHaveLength(4);
    expect(sql[0]).toMatch(/FROM pets p WHERE p\.id = \$2 AND p\.user_id = \$1 FOR SHARE OF p/);
    expect(sql[1]).toMatch(/pet_training_shifts/);
    expect(sql[1]).toMatch(/pet_plan_items/);
    // El plan es común a los cuatro turnos: se comprueba por mascota y ejercicio, sin columna shift.
    expect(sql[1]).toMatch(/i\.pet_id = \$2 AND i\.user_id = \$1 AND i\.exercise_id = \$3/);
    expect(sql[1]).not.toMatch(/\bi\.shift\b/);
    expect(sql[2]).toMatch(
      /INSERT INTO training_logs .* ON CONFLICT \(pet_id, exercise_id, trained_on, shift\) WHERE shift IS NOT NULL DO UPDATE/,
    );
    // Todo dentro de una única transacción confirmada.
    expect(statements[0]?.text).toBe('BEGIN');
    expect(statements.at(-1)?.text).toBe('COMMIT');
  });

  it('parametriza todo y toma el usuario del argumento', async () => {
    const { pool, statements } = fakePool(happy());
    await score(pool);
    const [lock, read, write, fetch] = statements.filter((s) => !CONTROL.test(s.text));
    expect(lock?.values).toEqual([USER, PET]);
    expect(read?.values).toEqual([USER, PET, EXERCISE, 'manana', LEVEL]);
    expect(write?.values).toEqual([USER, PET, EXERCISE, LEVEL, 'manana', '2026-10-30', 3, 'Bien']);
    expect(fetch?.values).toEqual([USER, LOG_ID]);
    for (const s of [lock, read, write, fetch]) {
      expect(s?.text).not.toContain(PET);
      expect(s?.text).not.toContain('Bien');
    }
  });

  it('devuelve el registro con su turno y sin el propietario', async () => {
    const { pool } = fakePool(happy());
    const result = await score(pool);
    expect(result).toMatchObject({
      scored: true,
      trainingLog: { id: LOG_ID, shift: 'manana', score: 3, trainedOn: '2026-10-30' },
    });
    expect(JSON.stringify(result)).not.toContain(USER);
  });

  it.each([
    ['exercise_not_found', { exercise_ok: false }],
    ['level_not_found', { level_exercise_id: null }],
    ['level_exercise_mismatch', { level_exercise_id: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b99' }],
    ['shift_disabled', { enabled: false }],
    ['exercise_not_in_plan', { in_plan: false }],
  ])('%s: no escribe nada', async (reason, overrides) => {
    const { pool, statements } = fakePool([{ rows: [{ ok: 1 }] }, state(overrides)]);
    expect(await score(pool)).toEqual({ scored: false, reason });
    expect(sqlOf(statements).some((t) => /INSERT INTO training_logs/.test(t))).toBe(false);
  });

  it('un turno desactivado se informa antes que un ejercicio fuera del plan', async () => {
    const { pool } = fakePool([{ rows: [{ ok: 1 }] }, state({ enabled: false, in_plan: false })]);
    expect(await score(pool)).toEqual({ scored: false, reason: 'shift_disabled' });
  });

  it('una mascota ajena o inexistente: pet_not_found, sin leer ni escribir más', async () => {
    const { pool, statements } = fakePool([{ rows: [], rowCount: 0 }]);
    expect(await score(pool)).toEqual({ scored: false, reason: 'pet_not_found' });
    expect(sqlOf(statements)).toHaveLength(1);
  });

  it('un fallo de la base de datos revierte, libera la conexión y se propaga', async () => {
    const boom = new Error('fallo interno');
    const { pool, statements, release } = fakePool([{ rows: [{ ok: 1 }] }, state(), boom]);
    await expect(score(pool)).rejects.toBe(boom);
    expect(statements.at(-1)?.text).toBe('ROLLBACK');
    expect(release).toHaveBeenCalled();
  });
});
