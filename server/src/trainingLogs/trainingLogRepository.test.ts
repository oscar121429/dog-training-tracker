import type { TrainingLogData } from '@dog-training/shared';
import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from '../db/transaction.js';
import { createTrainingLogRepository } from './trainingLogRepository.js';

// Pruebas del SQL generado con una base simulada (sin PostgreSQL): consultas parametrizadas, filtro por
// el usuario en cada operación y comprobación de propiedad en la misma sentencia que escribe. El
// comportamiento real contra PostgreSQL se prueba en routes/trainingLogs.int.test.ts.

const USER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PET = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const LEVEL = '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const LOG = '0b0f1c1e-4f6f-4a55-9a53-6f4f3c1f2a10';

const DATA: TrainingLogData = {
  petId: PET,
  levelId: LEVEL,
  trainedOn: '2026-10-29',
  score: 0,
  notes: "x'; DROP TABLE training_logs; --",
};

const RANGE = { min: '2026-09-29', max: '2026-10-29' };

type Call = { text: string; values: unknown[] | undefined };

const fakeDb = (responses: Array<{ rows?: unknown[]; rowCount?: number }>) => {
  const calls: Call[] = [];
  const queue = [...responses];
  const query = vi.fn(async (text: string, values?: unknown[]) => {
    calls.push({ text, values });
    const next = queue.shift() ?? { rows: [], rowCount: 0 };
    return { rows: next.rows ?? [], rowCount: next.rowCount ?? (next.rows ?? []).length };
  });
  return { db: { query } as unknown as Queryable, calls };
};

const row = (overrides: Record<string, unknown> = {}) => ({
  id: LOG,
  pet_id: PET,
  pet_name: 'Luna',
  exercise_id: '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01',
  exercise_name: 'Sentado',
  level_id: LEVEL,
  difficulty: 'facil',
  shift: null,
  trained_on: '2026-10-29',
  score: 0,
  notes: null,
  created_at: new Date('2026-10-29T10:00:00.123Z'),
  updated_at: new Date('2026-10-29T10:00:00.123Z'),
  cursor_created_at: '2026-10-29T10:00:00.123456Z',
  ...overrides,
});

describe('trainingLogRepository: consultas parametrizadas y aislamiento', () => {
  it('create: un INSERT ... SELECT que comprueba mascota del usuario y nivel accesible', async () => {
    const { db, calls } = fakeDb([{ rows: [{ id: LOG }] }, { rows: [row()] }]);
    const log = await createTrainingLogRepository(db).create(USER, DATA);

    expect(log).toMatchObject({
      id: LOG,
      score: 0,
      petName: 'Luna',
      exerciseName: 'Sentado',
      shift: null,
    });
    const insert = calls[0];
    expect(insert?.text).toMatch(/INSERT INTO training_logs/);
    expect(insert?.text).toMatch(/p\.user_id = \$1/);
    expect(insert?.text).toMatch(/ex\.user_id IS NULL OR ex\.user_id = \$1/);
    expect(insert?.values).toEqual([USER, PET, LEVEL, '2026-10-29', 0, DATA.notes]);
    // Los valores nunca se interpolan en el SQL.
    expect(insert?.text).not.toContain('DROP TABLE');
    expect(insert?.text).not.toContain(PET);
    // La lectura posterior también filtra por el usuario.
    expect(calls[1]?.text).toMatch(/t\.user_id = \$1/);
    expect(calls[1]?.values).toEqual([USER, LOG]);
  });

  it('create: exercise_id se deriva del nivel en el SQL, sin turno, y el cliente no lo aporta', async () => {
    const { db, calls } = fakeDb([{ rows: [{ id: LOG }] }, { rows: [row()] }]);
    await createTrainingLogRepository(db).create(USER, DATA);
    const text = calls[0]?.text ?? '';
    // Columnas: exercise_id se rellena con el ejercicio del nivel (lv.exercise_id) y no hay columna shift.
    expect(text).toMatch(
      /INSERT INTO training_logs \(user_id, pet_id, exercise_id, level_id, trained_on, score, notes\)/,
    );
    expect(text).toMatch(/SELECT \$1::uuid, p\.id, lv\.exercise_id, lv\.id, /);
    expect(text).toMatch(/JOIN exercise_levels lv ON lv\.id = \$3::uuid/);
    expect(text).toMatch(/JOIN exercises ex ON ex\.id = lv\.exercise_id/);
    expect(text).not.toMatch(/\bshift\b/);
    // Ningún parámetro lleva el ejercicio: solo usuario, mascota, nivel, fecha, puntuación y notas.
    expect(calls[0]?.values).toHaveLength(6);
  });

  it('create: si no se escribe ninguna fila (mascota o nivel no accesibles) devuelve null', async () => {
    const { db, calls } = fakeDb([{ rows: [] }]);
    expect(await createTrainingLogRepository(db).create(USER, DATA)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('update: filtra por sesión y usuario y comprueba mascota y nivel en la misma sentencia', async () => {
    const { db, calls } = fakeDb([{ rows: [{ id: LOG }] }, { rows: [row({ score: 4 })] }]);
    const log = await createTrainingLogRepository(db).update(
      USER,
      LOG,
      { ...DATA, score: 4 },
      RANGE,
    );
    expect(log?.score).toBe(4);
    const update = calls[0];
    expect(update?.text).toMatch(/WHERE t\.id = \$2 AND t\.user_id = \$1/);
    // La fecha solo puede cambiar si es la guardada o está dentro del intervalo permitido.
    expect(update?.text).toMatch(
      /AND \(t\.trained_on = \$5::date OR \$5::date BETWEEN \$8::date AND \$9::date\)/,
    );
    expect(update?.text).toMatch(
      /EXISTS \(SELECT 1 FROM pets p WHERE p\.id = \$3 AND p\.user_id = \$1\)/,
    );
    expect(update?.text).toMatch(/ex\.user_id IS NULL OR ex\.user_id = \$1/);
    // exercise_id sigue al nivel nuevo.
    expect(update?.text).toMatch(/level_id = lv\.id, exercise_id = lv\.exercise_id/);
    expect(update?.values).toEqual([
      USER,
      LOG,
      PET,
      LEVEL,
      '2026-10-29',
      4,
      DATA.notes,
      RANGE.min,
      RANGE.max,
    ]);
  });

  it('update: con turno, la sentencia exige la misma mascota, la misma fecha y el mismo ejercicio, y nunca cambia el turno', async () => {
    const { db, calls } = fakeDb([{ rows: [{ id: LOG }] }, { rows: [row()] }]);
    await createTrainingLogRepository(db).update(USER, LOG, DATA, RANGE);
    const text = calls[0]?.text ?? '';
    expect(text).toMatch(
      /AND \(t\.shift IS NULL\s+OR \(t\.pet_id = \$3 AND t\.trained_on = \$5::date AND lv\.exercise_id = t\.exercise_id\)\)/,
    );
    // El turno solo se lee (WHERE): no aparece en el SET.
    const setClause = text.slice(text.indexOf(' SET ') + 5, text.indexOf(' FROM '));
    expect(setClause).not.toMatch(/shift/);
    expect(setClause).toMatch(/pet_id = \$3/);
  });

  it('update: una sesión ajena, inexistente o con referencias no accesibles devuelve null', async () => {
    const { db } = fakeDb([{ rows: [] }]);
    expect(await createTrainingLogRepository(db).update(USER, LOG, DATA, RANGE)).toBeNull();
  });

  it('get y delete filtran por el usuario', async () => {
    const { db, calls } = fakeDb([{ rows: [] }, { rowCount: 0 }, { rowCount: 1 }]);
    const repository = createTrainingLogRepository(db);
    expect(await repository.get(USER, LOG)).toBeNull();
    expect(calls[0]?.text).toMatch(/t\.user_id = \$1 AND t\.id = \$2/);
    expect(calls[0]?.values).toEqual([USER, LOG]);

    expect(await repository.delete(USER, LOG)).toBe(false);
    expect(calls[1]?.text).toMatch(/WHERE id = \$2 AND user_id = \$1/);
    expect(await repository.delete(USER, LOG)).toBe(true);
  });
});

describe('trainingLogRepository.findLevelExerciseId', () => {
  it('devuelve el ejercicio del nivel solo si es accesible para el usuario (consulta parametrizada)', async () => {
    const exerciseId = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
    const { db, calls } = fakeDb([{ rows: [{ exercise_id: exerciseId }] }, { rows: [] }]);
    const repository = createTrainingLogRepository(db);
    expect(await repository.findLevelExerciseId(USER, LEVEL)).toBe(exerciseId);
    expect(calls[0]?.text).toMatch(/lv\.id = \$2 AND \(ex\.user_id IS NULL OR ex\.user_id = \$1\)/);
    expect(calls[0]?.values).toEqual([USER, LEVEL]);
    expect(await repository.findLevelExerciseId(USER, LEVEL)).toBeNull();
  });
});

describe('trainingLogRepository: turno y ejercicio en las lecturas', () => {
  it('devuelve el turno y el ejercicio guardados; null para un registro sin turno', async () => {
    const { db, calls } = fakeDb([
      { rows: [row(), row({ id: 'a1f3b0e0-2c0a-4a43-8d57-0a6f3f1d9b02', shift: 'noche' })] },
    ]);
    const page = await createTrainingLogRepository(db).list(USER, { limit: 20 });
    expect(page?.logs.map((log) => log.shift)).toEqual([null, 'noche']);
    // El ejercicio sale de la columna guardada, no de una derivación por nivel.
    expect(calls[0]?.text).toMatch(/SELECT t\.id, t\.pet_id, p\.name AS pet_name, t\.exercise_id,/);
    expect(calls[0]?.text).toMatch(/JOIN exercises e ON e\.id = t\.exercise_id/);
    expect(calls[0]?.text).toMatch(/t\.shift,/);
  });

  it('filtra por turno y por ejercicio con parámetros, sin interpolar valores', async () => {
    const exerciseId = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
    const { db, calls } = fakeDb([{ rows: [{}], rowCount: 1 }, { rows: [] }]);
    await createTrainingLogRepository(db).list(USER, { exerciseId, shift: 'tarde', limit: 5 });
    // Ejercicio accesible (consulta 1); el listado filtra por t.exercise_id y t.shift.
    const query = calls[1];
    expect(query?.text).toMatch(/t\.user_id = \$1 AND t\.exercise_id = \$2 AND t\.shift = \$3/);
    expect(query?.values).toEqual([USER, exerciseId, 'tarde', 6]);
    expect(query?.text).not.toContain('tarde');
  });

  it('el filtro de turno se combina con mascota, fechas y cursor', async () => {
    const cursor = { trainedOn: '2026-10-29', createdAt: '2026-10-29T10:00:00.000002Z', id: LOG };
    const { db, calls } = fakeDb([{ rows: [{}], rowCount: 1 }, { rows: [] }]);
    await createTrainingLogRepository(db).list(USER, {
      petId: PET,
      shift: 'casa',
      from: '2026-10-01',
      to: '2026-10-29',
      cursor,
      limit: 10,
    });
    expect(calls[1]?.text).toMatch(
      /t\.pet_id = \$2 AND t\.shift = \$3 AND t\.trained_on >= \$4::date AND t\.trained_on <= \$5::date/,
    );
    expect(calls[1]?.values).toEqual([
      USER,
      PET,
      'casa',
      '2026-10-01',
      '2026-10-29',
      '2026-10-29',
      cursor.createdAt,
      LOG,
      11,
    ]);
  });

  it('sin filtro de turno no limita por turno (los registros sin turno siguen apareciendo)', async () => {
    const { db, calls } = fakeDb([{ rows: [] }]);
    await createTrainingLogRepository(db).list(USER, { limit: 20 });
    expect(calls[0]?.text).not.toMatch(/t\.shift =/);
    expect(calls[0]?.text).not.toMatch(/shift IS NOT NULL/);
  });
});

describe('trainingLogRepository.list', () => {
  it('sin filtros consulta solo al usuario, ordena de forma estable y pide una fila más', async () => {
    const { db, calls } = fakeDb([{ rows: [] }]);
    const page = await createTrainingLogRepository(db).list(USER, { limit: 20 });
    expect(page).toEqual({ logs: [], nextCursor: null });
    const query = calls[0];
    expect(query?.text).toMatch(
      /WHERE t\.user_id = \$1\s+ORDER BY t\.trained_on DESC, t\.created_at DESC, t\.id DESC\s+LIMIT \$2/,
    );
    expect(query?.values).toEqual([USER, 21]);
  });

  it('con filtros comprueba antes que la mascota y el ejercicio son accesibles', async () => {
    const { db, calls } = fakeDb([
      { rows: [{}], rowCount: 1 },
      { rows: [{}], rowCount: 1 },
      { rows: [] },
    ]);
    const exerciseId = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
    await createTrainingLogRepository(db).list(USER, {
      petId: PET,
      exerciseId,
      from: '2026-09-01',
      to: '2026-10-29',
      limit: 5,
    });
    expect(calls[0]?.text).toMatch(/FROM pets WHERE id = \$2 AND user_id = \$1/);
    expect(calls[1]?.text).toMatch(
      /FROM exercises WHERE id = \$2 AND \(user_id IS NULL OR user_id = \$1\)/,
    );
    const query = calls[2];
    expect(query?.text).toMatch(/t\.user_id = \$1 AND t\.pet_id = \$2 AND t\.exercise_id = \$3/);
    expect(query?.values).toEqual([USER, PET, exerciseId, '2026-09-01', '2026-10-29', 6]);
  });

  it('devuelve null (404) si la mascota o el ejercicio filtrados no son accesibles', async () => {
    const pet = fakeDb([{ rows: [], rowCount: 0 }]);
    expect(
      await createTrainingLogRepository(pet.db).list(USER, { petId: PET, limit: 5 }),
    ).toBeNull();
    expect(pet.calls).toHaveLength(1);

    const exercise = fakeDb([{ rows: [], rowCount: 0 }]);
    expect(
      await createTrainingLogRepository(exercise.db).list(USER, { exerciseId: LEVEL, limit: 5 }),
    ).toBeNull();
  });

  it('con más filas que el límite devuelve el cursor de la última fila de la página', async () => {
    const rows = [
      row({
        id: 'a1f3b0e0-2c0a-4a43-8d57-0a6f3f1d9b01',
        cursor_created_at: '2026-10-29T10:00:00.000003Z',
      }),
      row({
        id: 'a1f3b0e0-2c0a-4a43-8d57-0a6f3f1d9b02',
        cursor_created_at: '2026-10-29T10:00:00.000002Z',
      }),
      row({
        id: 'a1f3b0e0-2c0a-4a43-8d57-0a6f3f1d9b03',
        cursor_created_at: '2026-10-29T10:00:00.000001Z',
      }),
    ];
    const { db } = fakeDb([{ rows }]);
    const page = await createTrainingLogRepository(db).list(USER, { limit: 2 });
    expect(page?.logs.map((log) => log.id)).toEqual([rows[0]?.id, rows[1]?.id]);
    expect(page?.nextCursor).toEqual({
      trainedOn: '2026-10-29',
      createdAt: '2026-10-29T10:00:00.000002Z',
      id: rows[1]?.id,
    });
  });

  it('el cursor se aplica como comparación de filas parametrizada', async () => {
    const { db, calls } = fakeDb([{ rows: [] }]);
    const cursor = { trainedOn: '2026-10-29', createdAt: '2026-10-29T10:00:00.000002Z', id: LOG };
    await createTrainingLogRepository(db).list(USER, { limit: 10, cursor });
    expect(calls[0]?.text).toMatch(
      /\(t\.trained_on, t\.created_at, t\.id\) < \(\$2::date, \$3::timestamptz, \$4::uuid\)/,
    );
    expect(calls[0]?.values).toEqual([USER, '2026-10-29', cursor.createdAt, LOG, 11]);
  });

  it('con exactamente el límite de filas no hay página siguiente', async () => {
    const { db } = fakeDb([{ rows: [row(), row({ id: 'a1f3b0e0-2c0a-4a43-8d57-0a6f3f1d9b02' })] }]);
    const page = await createTrainingLogRepository(db).list(USER, { limit: 2 });
    expect(page?.logs).toHaveLength(2);
    expect(page?.nextCursor).toBeNull();
  });
});

describe('trainingLogRepository.getStats', () => {
  const EXERCISE = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
  const QUERY = { petId: PET, from: '2026-10-01', to: '2026-10-31' };
  const FOUND = { rows: [{ '?column?': 1 }], rowCount: 1 };
  const seriesRow = (overrides: Record<string, unknown> = {}) => ({
    date: '2026-10-29',
    average_score: 2.5,
    score_count: 2,
    ...overrides,
  });
  const weekRow = (overrides: Record<string, unknown> = {}) => ({
    week_start: '2026-10-26',
    active_days: 2,
    score_count: 3,
    average_score: 2.67,
    ...overrides,
  });

  it('agrega por día y por semana y traduce las filas al contrato (fechas y medias tal cual)', async () => {
    const { db } = fakeDb([
      FOUND,
      {
        rows: [seriesRow({ date: '2026-10-28', average_score: 0, score_count: 1 }), seriesRow()],
      },
      { rows: [weekRow()] },
    ]);
    const stats = await createTrainingLogRepository(db).getStats(USER, QUERY);
    expect(stats).toEqual({
      series: [
        { date: '2026-10-28', averageScore: 0, scoreCount: 1 },
        { date: '2026-10-29', averageScore: 2.5, scoreCount: 2 },
      ],
      weeks: [{ weekStart: '2026-10-26', activeDays: 2, scoreCount: 3, averageScore: 2.67 }],
    });
  });

  it('sin registros devuelve listas vacías (no inventa ceros ni días)', async () => {
    const { db } = fakeDb([FOUND, { rows: [] }, { rows: [] }]);
    expect(await createTrainingLogRepository(db).getStats(USER, QUERY)).toEqual({
      series: [],
      weeks: [],
    });
  });

  it('comprueba primero que la mascota es del usuario; si no, null y no agrega nada', async () => {
    const { db, calls } = fakeDb([{ rows: [], rowCount: 0 }]);
    expect(await createTrainingLogRepository(db).getStats(USER, QUERY)).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).toMatch(/FROM pets WHERE id = \$2 AND user_id = \$1/);
    expect(calls[0]?.values).toEqual([USER, PET]);
  });

  it('con ejercicio filtrado comprueba que es accesible; si no, null y no agrega nada', async () => {
    const { db, calls } = fakeDb([FOUND, { rows: [], rowCount: 0 }]);
    const stats = await createTrainingLogRepository(db).getStats(USER, {
      ...QUERY,
      exerciseId: EXERCISE,
    });
    expect(stats).toBeNull();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.text).toMatch(/user_id IS NULL OR user_id = \$1/);
    expect(calls[1]?.values).toEqual([USER, EXERCISE]);
  });

  it('limita siempre por usuario, mascota y fechas con parámetros, y excluye registros sin puntuación', async () => {
    const { db, calls } = fakeDb([FOUND, { rows: [] }, { rows: [] }]);
    await createTrainingLogRepository(db).getStats(USER, QUERY);
    for (const call of calls.slice(1)) {
      expect(call.text).toMatch(/t\.user_id = \$1 AND t\.pet_id = \$2/);
      expect(call.text).toMatch(/t\.trained_on >= \$3::date AND t\.trained_on <= \$4::date/);
      expect(call.text).toMatch(/t\.score IS NOT NULL/);
      // El 0 es una puntuación real: ningún filtro lo excluye.
      expect(call.text).not.toMatch(/score\s*(>|<>|!=)\s*0/);
      expect(call.text).not.toMatch(/exercise_id|t\.shift/);
      expect(call.values).toEqual([USER, PET, '2026-10-01', '2026-10-31']);
    }
  });

  it('el filtro por ejercicio y por turno se añade como parámetro, en las dos consultas', async () => {
    const { db, calls } = fakeDb([FOUND, FOUND, { rows: [] }, { rows: [] }]);
    await createTrainingLogRepository(db).getStats(USER, {
      ...QUERY,
      exerciseId: EXERCISE,
      shift: 'tarde',
    });
    for (const call of calls.slice(2)) {
      expect(call.text).toMatch(/t\.exercise_id = \$5 AND t\.shift = \$6/);
      expect(call.values).toEqual([USER, PET, '2026-10-01', '2026-10-31', EXERCISE, 'tarde']);
      expect(call.text).not.toContain(EXERCISE);
      expect(call.text).not.toContain('tarde');
    }
  });

  it('solo el turno: el parámetro del turno es el quinto', async () => {
    const { db, calls } = fakeDb([FOUND, { rows: [] }, { rows: [] }]);
    await createTrainingLogRepository(db).getStats(USER, { ...QUERY, shift: 'casa' });
    expect(calls[1]?.text).toMatch(/t\.shift = \$5/);
    expect(calls[1]?.values).toEqual([USER, PET, '2026-10-01', '2026-10-31', 'casa']);
  });

  it('separa por fecha y por semana (lunes) en SQL, con medias redondeadas y recuentos enteros', async () => {
    const { db, calls } = fakeDb([FOUND, { rows: [] }, { rows: [] }]);
    await createTrainingLogRepository(db).getStats(USER, QUERY);
    expect(calls[1]?.text).toMatch(/GROUP BY t\.trained_on/);
    expect(calls[1]?.text).toMatch(/ORDER BY t\.trained_on ASC/);
    expect(calls[1]?.text).toMatch(/ROUND\(AVG\(t\.score\), 2\)::float8/);
    expect(calls[1]?.text).toMatch(/COUNT\(\*\)::int/);
    expect(calls[2]?.text).toMatch(/GROUP BY date_trunc\('week', t\.trained_on\)/);
    expect(calls[2]?.text).toMatch(/COUNT\(DISTINCT t\.trained_on\)::int/);
  });

  it('un fallo de la base de datos se propaga (la ruta lo convierte en 500 genérico)', async () => {
    const query = vi.fn(async () => {
      throw new Error('connection terminated');
    });
    const repo = createTrainingLogRepository({ query } as unknown as Queryable);
    await expect(repo.getStats(USER, QUERY)).rejects.toThrow('connection terminated');
  });

  it('un fallo en la agregación, tras comprobar el acceso, también se propaga', async () => {
    let n = 0;
    const query = vi.fn(async () => {
      n += 1;
      if (n === 1) return { rows: [{}], rowCount: 1 };
      throw new Error('boom');
    });
    const repo = createTrainingLogRepository({ query } as unknown as Queryable);
    await expect(repo.getStats(USER, QUERY)).rejects.toThrow('boom');
  });
});
