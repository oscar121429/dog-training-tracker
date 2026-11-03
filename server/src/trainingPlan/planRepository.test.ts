import {
  trainingDaySchema,
  trainingPlanSchema,
  type TrainingPlanData,
  type TrainingShift,
} from '@dog-training/shared';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createPlanRepository } from './planRepository.js';

// Pruebas del SQL y de la lógica con una base simulada (sin PostgreSQL): consultas parametrizadas,
// propiedad de la mascota comprobada antes de escribir, orden de las sentencias dentro de la
// transacción y mapeo a los contratos compartidos. El comportamiento real contra PostgreSQL se prueba
// en planRepository.int.test.ts.

const USER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PET = '5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';
const EX_A = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const EX_B = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02';
const ITEM_A = '9a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const ITEM_B = '9a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b02';
const LEVEL = '8a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11';

type Response = { rows?: unknown[]; rowCount?: number } | Error;

// Pool simulado: `connect` devuelve un cliente cuyas sentencias de control de la transacción (BEGIN,
// COMMIT, ROLLBACK) no consumen respuestas; el resto toma la siguiente de la cola.
const fakePool = (responses: Response[]) => {
  const queue = [...responses];
  const statements: Array<{ text: string; values: unknown[] | undefined }> = [];
  const release = vi.fn();
  const query = vi.fn(async (text: string, values?: unknown[]) => {
    statements.push({ text, values });
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text)) return { rows: [], rowCount: 0 };
    const next = queue.shift() ?? { rows: [], rowCount: 0 };
    if (next instanceof Error) throw next;
    return { rows: next.rows ?? [], rowCount: next.rowCount ?? (next.rows ?? []).length };
  });
  const pool = { query, connect: vi.fn(async () => ({ query, release })) } as unknown as pg.Pool;
  return { pool, statements, release };
};

const levels = [
  { id: LEVEL, difficulty: 'facil', instructions: 'Instrucciones', successCriteria: 'Criterio' },
];

const planRow = (
  shift: TrainingShift,
  overrides: Record<string, unknown> = {},
  enabled = true,
) => ({
  shift,
  enabled,
  item_id: null,
  position: null,
  ex_id: null,
  ex_is_global: null,
  ex_name: null,
  ex_category: null,
  ex_description: null,
  ex_created_at: null,
  ex_updated_at: null,
  ex_levels: null,
  ...overrides,
});

const itemFields = (itemId: string, exerciseId: string, name: string, position: number) => ({
  item_id: itemId,
  position,
  ex_id: exerciseId,
  ex_is_global: true,
  ex_name: name,
  ex_category: 'obediencia',
  ex_description: null,
  ex_created_at: new Date('2026-10-01T10:00:00.000Z'),
  ex_updated_at: new Date('2026-10-01T10:00:00.000Z'),
  ex_levels: levels,
});

const ALL_SHIFTS = ['casa', 'manana', 'tarde', 'noche'] as const;

const shiftRow = (shift: TrainingShift, enabled = true) => ({ shift, enabled });
const fourShiftRows = (disabled: TrainingShift[] = []) =>
  ALL_SHIFTS.map((shift) => shiftRow(shift, !disabled.includes(shift)));

describe('planRepository.getPlan', () => {
  // Una transacción de solo lectura: BEGIN, SET TRANSACTION, turnos, lista y COMMIT.
  const readResponses = (shiftRows: unknown[], itemRows: unknown[] = []): Response[] => [
    { rows: [] }, // SET TRANSACTION
    { rows: shiftRows },
    { rows: itemRows },
  ];

  it('lee en una única instantánea de solo lectura, con consultas parametrizadas por usuario y mascota', async () => {
    const { pool, statements } = fakePool(readResponses(fourShiftRows()));
    await createPlanRepository(pool).getPlan(USER, PET);

    expect(statements.map((s) => s.text).slice(0, 2)).toEqual([
      'BEGIN',
      'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY',
    ]);
    expect(statements.map((s) => s.text).slice(-1)).toEqual(['COMMIT']);

    const [, , shifts, items] = statements;
    expect(shifts?.text).toMatch(/p\.id = \$2 AND p\.user_id = \$1/);
    expect(shifts?.text).toMatch(/unnest\(\$3::text\[\]\) AS s \(shift\)/);
    expect(shifts?.values).toEqual([USER, PET, ['casa', 'manana', 'tarde', 'noche']]);
    expect(items?.text).toMatch(/FROM pet_plan_items i/);
    expect(items?.text).toMatch(/WHERE i\.pet_id = \$2 AND i\.user_id = \$1/);
    expect(items?.text).toMatch(/ORDER BY i\.position/);
    expect(items?.values).toEqual([USER, PET]);
    for (const statement of [shifts, items]) {
      expect(statement?.text).not.toContain(USER);
      expect(statement?.text).not.toContain(PET);
      expect(statement?.text).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    }
  });

  it('la lista se lee sin filtrar ni multiplicar por turno (una sola fila por ejercicio)', async () => {
    const { pool, statements } = fakePool(readResponses(fourShiftRows()));
    await createPlanRepository(pool).getPlan(USER, PET);
    const items = statements[3]?.text ?? '';
    expect(items).not.toMatch(/\bshift\b/);
    expect(items).not.toMatch(/CROSS JOIN/);
  });

  it('devuelve null sin leer la lista si la mascota no es del usuario o no existe (sin filas)', async () => {
    const { pool, statements } = fakePool(readResponses([]));
    expect(await createPlanRepository(pool).getPlan(USER, PET)).toBeNull();
    expect(statements.filter((s) => s.text.includes('pet_plan_items'))).toHaveLength(0);
    expect(statements.map((s) => s.text).slice(-1)).toEqual(['COMMIT']);
  });

  it('plan vacío: los cuatro turnos activos y ninguna lista', async () => {
    const { pool } = fakePool(readResponses(fourShiftRows()));
    const plan = await createPlanRepository(pool).getPlan(USER, PET);
    expect(plan).toEqual({ shifts: fourShiftRows(), items: [] });
    expect(trainingPlanSchema.safeParse(plan).success).toBe(true);
  });

  it('plan con ejercicios: una lista común por posición y el estado de cada turno', async () => {
    const { pool } = fakePool(
      readResponses(fourShiftRows(['manana']), [
        itemFields(ITEM_B, EX_B, 'Quieto', 0),
        itemFields(ITEM_A, EX_A, 'Sentado', 1),
      ]),
    );
    const plan = await createPlanRepository(pool).getPlan(USER, PET);

    expect(plan?.shifts.map((s) => s.shift)).toEqual(['casa', 'manana', 'tarde', 'noche']);
    expect(plan?.shifts.map((s) => s.enabled)).toEqual([true, false, true, true]);
    expect(plan?.items.map((i) => [i.position, i.exercise.name])).toEqual([
      [0, 'Quieto'],
      [1, 'Sentado'],
    ]);
    expect(plan?.items[0]?.id).toBe(ITEM_B);
    // Cumple el contrato compartido y no expone el propietario.
    expect(trainingPlanSchema.safeParse(plan).success).toBe(true);
    expect(JSON.stringify(plan)).not.toContain(USER);
    // Los turnos solo llevan su estado: la lista no se repite por turno.
    for (const shift of plan?.shifts ?? []) expect(shift).not.toHaveProperty('items');
  });

  it('los cuatro estados son independientes: todas las combinaciones se reflejan tal cual', async () => {
    for (const disabled of [
      [],
      ['casa'],
      ['tarde', 'noche'],
      [...ALL_SHIFTS],
    ] as TrainingShift[][]) {
      const { pool } = fakePool(
        readResponses(fourShiftRows(disabled), [itemFields(ITEM_A, EX_A, 'Sentado', 0)]),
      );
      const plan = await createPlanRepository(pool).getPlan(USER, PET);
      expect(plan?.shifts.filter((s) => !s.enabled).map((s) => s.shift)).toEqual(disabled);
      // Desactivar turnos no quita ejercicios.
      expect(plan?.items).toHaveLength(1);
    }
  });

  it('aunque falten filas de algún turno, devuelve siempre los cuatro (activos por defecto)', async () => {
    const { pool } = fakePool(readResponses([shiftRow('tarde', false)]));
    const plan = await createPlanRepository(pool).getPlan(USER, PET);
    expect(plan?.shifts.map((s) => [s.shift, s.enabled])).toEqual([
      ['casa', true],
      ['manana', true],
      ['tarde', false],
      ['noche', true],
    ]);
  });

  it('descarta una fila sin ejercicio (no accesible) en lugar de romper', async () => {
    const { pool } = fakePool(
      readResponses(fourShiftRows(), [
        { ...itemFields(ITEM_A, EX_A, 'Sentado', 0), ex_id: null },
        itemFields(ITEM_B, EX_B, 'Quieto', 1),
      ]),
    );
    const plan = await createPlanRepository(pool).getPlan(USER, PET);
    expect(plan?.items.map((i) => i.exercise.name)).toEqual(['Quieto']);
  });

  it('un fallo de la base de datos deshace la transacción y se propaga', async () => {
    const failure = new Error('fallo simulado');
    const { pool, statements, release } = fakePool([{ rows: [] }, failure]);
    await expect(createPlanRepository(pool).getPlan(USER, PET)).rejects.toBe(failure);
    expect(statements.map((s) => s.text).slice(-1)).toEqual(['ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });
});

const input = (
  exerciseIds: string[] = [],
  disabled: TrainingShift[] = ['tarde'],
): TrainingPlanData => ({
  exerciseIds,
  shifts: ALL_SHIFTS.map((shift) => ({ shift, enabled: !disabled.includes(shift) })),
});

const controlStatements = (statements: Array<{ text: string }>): string[] =>
  statements.map((s) => s.text).filter((text) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(text));

describe('planRepository.replacePlan', () => {
  const planReads = (): Response[] => [
    { rows: fourShiftRows() }, // turnos
    { rows: [] }, // lista
  ];
  const okResponses = (accessibleCount: number): Response[] => [
    { rows: [{ '?column?': 1 }] }, // bloqueo de la mascota
    ...(accessibleCount > 0 ? [{ rows: Array(accessibleCount).fill({ id: 'x' }) }] : []),
    { rows: [], rowCount: 4 }, // turnos
    { rows: [], rowCount: 0 }, // elementos
    { rows: [], rowCount: 0 }, // borrado
    ...planReads(), // lectura final
  ];

  const kind = (text: string): string =>
    [
      ['BEGIN', /^BEGIN$/],
      ['lock-pet', /^SELECT 1 FROM pets\s.*FOR UPDATE/s],
      ['check-exercises', /^SELECT id FROM exercises\s.*FOR KEY SHARE/s],
      ['upsert-shifts', /^INSERT INTO pet_training_shifts/],
      ['upsert-items', /^INSERT INTO pet_plan_items/],
      ['delete-items', /^DELETE FROM pet_plan_items/],
      ['read-shifts', /^\s*SELECT s\.shift/],
      ['read-items', /^\s*SELECT i\.id AS item_id/],
      ['COMMIT', /^COMMIT$/],
    ].find(([, pattern]) => (pattern as RegExp).test(text))?.[0] as string;

  it('ejecuta en una transacción, en orden: bloqueo, comprobación, turnos, elementos, borrado, lectura', async () => {
    const { pool, statements, release } = fakePool(okResponses(2));
    const result = await createPlanRepository(pool).replacePlan(USER, PET, input([EX_A, EX_B]));

    expect(result.replaced).toBe(true);
    expect(statements.map((s) => kind(s.text))).toEqual([
      'BEGIN',
      'lock-pet',
      'check-exercises',
      'upsert-shifts',
      'upsert-items',
      'delete-items',
      'read-shifts',
      'read-items',
      'COMMIT',
    ]);
    expect(statements[1]?.text).toMatch(/FOR UPDATE/);
    expect(statements[2]?.text).toMatch(/FOR KEY SHARE/);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('devuelve el plan guardado con el contrato compartido', async () => {
    const { pool } = fakePool([
      { rows: [{ '?column?': 1 }] },
      { rows: [{ id: EX_A }, { id: EX_B }] },
      { rows: [], rowCount: 4 },
      { rows: [], rowCount: 2 },
      { rows: [], rowCount: 0 },
      { rows: fourShiftRows(['tarde']) },
      { rows: [itemFields(ITEM_B, EX_B, 'Quieto', 0), itemFields(ITEM_A, EX_A, 'Sentado', 1)] },
    ]);
    const result = await createPlanRepository(pool).replacePlan(USER, PET, input([EX_B, EX_A]));
    expect(result.replaced).toBe(true);
    if (result.replaced) {
      expect(trainingPlanSchema.safeParse(result.plan).success).toBe(true);
      expect(result.plan.items.map((i) => i.exercise.name)).toEqual(['Quieto', 'Sentado']);
      expect(result.plan.shifts.map((s) => s.enabled)).toEqual([true, true, false, true]);
    }
  });

  it('guarda el orden común: la posición es el índice en exerciseIds, una sola fila por ejercicio', async () => {
    const { pool, statements } = fakePool(okResponses(2));
    await createPlanRepository(pool).replacePlan(USER, PET, input([EX_B, EX_A]));

    const items = statements.find((s) => s.text.includes('INSERT INTO pet_plan_items'));
    expect(items?.values).toEqual([USER, PET, [EX_B, EX_A], [0, 1]]);
    // Sin turno: no se crean copias por turno.
    expect(items?.text).not.toMatch(/\bshift\b/);
    // Árbitro no diferible (pet_id, exercise_id); la posición, diferible, se comprueba al confirmar.
    expect(items?.text).toMatch(/ON CONFLICT \(pet_id, exercise_id\)/);
    expect(items?.text).toMatch(/DO UPDATE SET position = EXCLUDED\.position/);
    const check = statements.find((s) => s.text.includes('FOR KEY SHARE'));
    expect(check?.values).toEqual([USER, [EX_B, EX_A]]);
    const removal = statements.find((s) => s.text.includes('DELETE FROM pet_plan_items'));
    expect(removal?.values).toEqual([USER, PET, [EX_B, EX_A]]);
    expect(removal?.text).toMatch(/p\.pet_id = \$2 AND p\.user_id = \$1/);
    expect(removal?.text).toMatch(/NOT \(p\.exercise_id = ANY\(\$3::uuid\[\]\)\)/);
  });

  it('un plan con 30 ejercicios genera 30 posiciones, de 0 a 29', async () => {
    const thirty = Array.from(
      { length: 30 },
      (_, i) => `7a1f3b0e-2c0a-4a43-8d57-${String(i).padStart(12, '0')}`,
    );
    const { pool, statements } = fakePool(okResponses(30));
    await createPlanRepository(pool).replacePlan(USER, PET, input(thirty));
    const items = statements.find((s) => s.text.includes('INSERT INTO pet_plan_items'));
    expect(items?.values?.[3]).toEqual(Array.from({ length: 30 }, (_, i) => i));
  });

  it('actualiza el estado de los cuatro turnos y solo toca updated_at si cambia', async () => {
    const { pool, statements } = fakePool(okResponses(0));
    await createPlanRepository(pool).replacePlan(USER, PET, input());

    const shifts = statements.find((s) => s.text.includes('INSERT INTO pet_training_shifts'));
    expect(shifts?.values).toEqual([
      USER,
      PET,
      ['casa', 'manana', 'tarde', 'noche'],
      [true, true, false, true],
    ]);
    expect(shifts?.text).toMatch(/ON CONFLICT \(pet_id, shift\)/);
    expect(shifts?.text).toMatch(/IS DISTINCT FROM EXCLUDED\.enabled/);
  });

  it('cada combinación de estados se envía tal cual, también con todos los turnos desactivados', async () => {
    for (const disabled of [
      [],
      ['casa'],
      ['manana', 'noche'],
      [...ALL_SHIFTS],
    ] as TrainingShift[][]) {
      const { pool, statements } = fakePool(okResponses(1));
      await createPlanRepository(pool).replacePlan(USER, PET, input([EX_A], disabled));
      const shifts = statements.find((s) => s.text.includes('INSERT INTO pet_training_shifts'));
      expect(shifts?.values?.[3]).toEqual(ALL_SHIFTS.map((shift) => !disabled.includes(shift)));
      // Desactivar turnos no toca la lista de ejercicios.
      const items = statements.find((s) => s.text.includes('INSERT INTO pet_plan_items'));
      expect(items?.values?.[2]).toEqual([EX_A]);
    }
  });

  it('un plan sin ejercicios no comprueba ejercicios y vacía la lista', async () => {
    const { pool, statements } = fakePool(okResponses(0));
    await createPlanRepository(pool).replacePlan(USER, PET, input());

    expect(statements.some((s) => s.text.includes('FOR KEY SHARE'))).toBe(false);
    const removal = statements.find((s) => s.text.includes('DELETE FROM pet_plan_items'));
    expect(removal?.values).toEqual([USER, PET, []]);
  });

  it('no toca nunca el historial de entrenamientos', async () => {
    const { pool, statements } = fakePool(okResponses(1));
    await createPlanRepository(pool).replacePlan(USER, PET, input([EX_A]));

    expect(statements.some((s) => /training_logs/i.test(s.text))).toBe(false);
  });

  it('mascota ajena o inexistente: no escribe nada y lo indica', async () => {
    const { pool, statements } = fakePool([{ rows: [], rowCount: 0 }]);
    const result = await createPlanRepository(pool).replacePlan(USER, PET, input([EX_A]));

    expect(result).toEqual({ replaced: false, reason: 'pet_not_found' });
    expect(statements.some((s) => /INSERT|DELETE/.test(s.text))).toBe(false);
  });

  it('ejercicio inexistente o no accesible: no escribe nada y lo indica', async () => {
    const { pool, statements } = fakePool([
      { rows: [{ '?column?': 1 }] },
      { rows: [{ id: EX_A }] }, // solo uno de los dos es accesible
    ]);
    const result = await createPlanRepository(pool).replacePlan(USER, PET, input([EX_A, EX_B]));

    expect(result).toEqual({ replaced: false, reason: 'exercise_not_found' });
    expect(statements.some((s) => /INSERT|DELETE/.test(s.text))).toBe(false);
    // Se confirma una transacción sin cambios (no se queda abierta).
    expect(controlStatements(statements)).toEqual(['BEGIN', 'COMMIT']);
  });

  it('si falla una sentencia deshace la transacción, libera la conexión y relanza el error', async () => {
    const failure = new Error('fallo simulado');
    const { pool, statements, release } = fakePool([
      { rows: [{ '?column?': 1 }] },
      { rows: [{ id: EX_A }] },
      failure,
    ]);

    await expect(createPlanRepository(pool).replacePlan(USER, PET, input([EX_A]))).rejects.toBe(
      failure,
    );
    expect(controlStatements(statements)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('un fallo al escribir los elementos tras guardar los turnos también deshace todo', async () => {
    const failure = new Error('violates check constraint');
    const { pool, statements } = fakePool([
      { rows: [{ '?column?': 1 }] },
      { rows: [{ id: EX_A }] },
      { rows: [], rowCount: 4 }, // turnos
      failure, // elementos
    ]);
    await expect(createPlanRepository(pool).replacePlan(USER, PET, input([EX_A]))).rejects.toBe(
      failure,
    );
    expect(controlStatements(statements)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(statements.some((s) => s.text.includes('DELETE FROM pet_plan_items'))).toBe(false);
  });
});

const LOG_A = 'aa1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b01';
const LOG_C = 'aa1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b03';
const LOG_LEGACY = 'aa1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b04';
const EX_C = '7a1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b03';
const DATE = '2026-10-30';

const dayRow = (shift: TrainingShift, overrides: Record<string, unknown> = {}, enabled = true) => ({
  ...planRow(shift, {}, enabled),
  planned: null,
  log_id: null,
  suggested_level_id: null,
  ...overrides,
});

const exerciseFields = (exerciseId: string, name: string) => {
  // Solo las columnas del ejercicio (sin las del elemento del plan).
  const fields: Record<string, unknown> = { ...itemFields('x', exerciseId, name, 0) };
  delete fields.item_id;
  delete fields.position;
  return fields;
};

const logRow = (id: string, shift: TrainingShift | null, exerciseId: string, name: string) => ({
  id,
  pet_id: PET,
  pet_name: 'Luna',
  exercise_id: exerciseId,
  exercise_name: name,
  level_id: LEVEL,
  difficulty: 'facil',
  shift,
  trained_on: DATE,
  score: 3,
  notes: null,
  created_at: new Date('2026-10-30T10:00:00.123Z'),
  updated_at: new Date('2026-10-30T10:00:00.123Z'),
  cursor_created_at: '2026-10-30T10:00:00.123456Z',
});

describe('planRepository.getDay', () => {
  const okResponses = (): Response[] => [
    { rows: [] }, // SET TRANSACTION
    { rows: [dayRow('casa'), dayRow('manana'), dayRow('tarde'), dayRow('noche')] },
    { rows: [] }, // registros del día
  ];

  it('lee en una transacción de solo lectura: instantánea única, estructura y registros', async () => {
    const { pool, statements, release } = fakePool(okResponses());
    const day = await createPlanRepository(pool).getDay(USER, PET, DATE);

    expect(day).not.toBeNull();
    expect(statements.map((s) => s.text.trim().split(/\s+/)[0])).toEqual([
      'BEGIN',
      'SET',
      'WITH',
      'SELECT',
      'COMMIT',
    ]);
    expect(statements[1]?.text).toBe('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    expect(statements[2]?.values).toEqual([USER, PET, ['casa', 'manana', 'tarde', 'noche'], DATE]);
    expect(statements[3]?.values).toEqual([USER, PET, DATE]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('el SQL ordena plan y fuera de plan, evita duplicados y solo lee', async () => {
    const { pool, statements } = fakePool(okResponses());
    await createPlanRepository(pool).getDay(USER, PET, DATE);

    const sql = statements[2]?.text ?? '';
    // Plan primero (por posición) y después los fuera de plan por created_at e id.
    expect(sql).toMatch(/ORDER BY array_position\(\$3::text\[\], s\.shift\), en\.planned DESC/);
    expect(sql).toMatch(/en\.planned_position,\s+en\.log_created_at,\s+en\.log_id/);
    // Los fuera de plan se excluyen del plan común: nunca duplican un ejercicio.
    expect(sql).toMatch(/UNION ALL/);
    expect(sql).toMatch(/WHERE NOT EXISTS \(\s*SELECT 1 FROM pet_plan_items i/);
    expect(sql).toMatch(/i\.pet_id = \$2 AND i\.user_id = \$1 AND i\.exercise_id = l\.exercise_id/);
    // El plan es común: se reparte en los cuatro turnos y pet_plan_items ya no tiene columna shift.
    expect(sql).toMatch(
      /FROM pet_plan_items i\s+CROSS JOIN unnest\(\$3::text\[\]\) AS sh \(shift\)/,
    );
    expect(sql).not.toMatch(/\bi\.shift\b/);
    // Solo registros con turno, de la mascota del usuario y de la fecha pedida.
    expect(sql).toMatch(/t\.pet_id = \$2 AND t\.user_id = \$1 AND t\.trained_on = \$4::date/);
    expect(sql).toMatch(/t\.shift IS NOT NULL/);
    expect(sql).toMatch(/p\.id = \$2 AND p\.user_id = \$1/);
    for (const text of statements.map((s) => s.text)) {
      expect(text).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
      expect(text).not.toContain(USER);
      expect(text).not.toContain(PET);
      expect(text).not.toContain(DATE);
    }
    // Registros del día: con y sin turno, filtrados por usuario, mascota y fecha.
    expect(statements[3]?.text).toMatch(
      /t\.user_id = \$1 AND t\.pet_id = \$2 AND t\.trained_on = \$3::date/,
    );
  });

  it('devuelve null sin leer registros si la mascota no es del usuario (sin filas)', async () => {
    const { pool, statements } = fakePool([{ rows: [] }, { rows: [] }]);
    const day = await createPlanRepository(pool).getDay(USER, PET, DATE);

    expect(day).toBeNull();
    expect(statements.filter((s) => s.text.includes('t.trained_on = $3::date'))).toHaveLength(0);
    expect(statements.map((s) => s.text).slice(-1)).toEqual(['COMMIT']);
  });

  it('une estructura y registros: plan primero, fuera de plan después y legacyLogs aparte', async () => {
    const { pool } = fakePool([
      { rows: [] },
      {
        rows: [
          dayRow('casa', {
            planned: true,
            log_id: LOG_A,
            suggested_level_id: LEVEL,
            ...exerciseFields(EX_A, 'Sentado'),
          }),
          dayRow('casa', { planned: true, ...exerciseFields(EX_B, 'Quieto') }),
          dayRow('casa', {
            planned: false,
            log_id: LOG_C,
            ...exerciseFields(EX_C, 'Ya no en el plan'),
          }),
          dayRow('manana'),
          dayRow('tarde', {}, false),
          dayRow('noche'),
        ],
      },
      {
        rows: [
          logRow(LOG_A, 'casa', EX_A, 'Sentado'),
          logRow(LOG_C, 'casa', EX_C, 'Ya no en el plan'),
          logRow(LOG_LEGACY, null, EX_A, 'Sentado'),
        ],
      },
    ]);
    const day = await createPlanRepository(pool).getDay(USER, PET, DATE);

    expect(trainingDaySchema.safeParse(day).success).toBe(true);
    expect(day?.date).toBe(DATE);
    expect(day?.shifts.map((s) => [s.shift, s.enabled])).toEqual([
      ['casa', true],
      ['manana', true],
      ['tarde', false],
      ['noche', true],
    ]);
    const casa = day?.shifts[0]?.entries ?? [];
    expect(casa.map((e) => [e.exercise.name, e.planned, e.log?.id ?? null])).toEqual([
      ['Sentado', true, LOG_A],
      ['Quieto', true, null],
      ['Ya no en el plan', false, LOG_C],
    ]);
    // Sin registro no hay puntuación, nunca un cero implícito.
    expect(casa[1]?.log).toBeNull();
    expect(casa[0]?.suggestedLevelId).toBe(LEVEL);
    expect(casa[1]?.suggestedLevelId).toBeNull();
    expect(casa[0]?.log?.shift).toBe('casa');
    // El registro sin turno solo aparece en legacyLogs.
    expect(day?.legacyLogs.map((l) => [l.id, l.shift])).toEqual([[LOG_LEGACY, null]]);
    expect(day?.shifts.flatMap((s) => s.entries).some((e) => e.log?.id === LOG_LEGACY)).toBe(false);
    expect(JSON.stringify(day)).not.toContain(USER);
  });

  it('aunque falten filas de algún turno, devuelve siempre los cuatro (activos por defecto)', async () => {
    const { pool } = fakePool([{ rows: [] }, { rows: [dayRow('tarde', {}, false)] }, { rows: [] }]);
    const day = await createPlanRepository(pool).getDay(USER, PET, DATE);

    expect(day?.shifts.map((s) => [s.shift, s.enabled, s.entries.length])).toEqual([
      ['casa', true, 0],
      ['manana', true, 0],
      ['tarde', false, 0],
      ['noche', true, 0],
    ]);
    expect(day?.legacyLogs).toEqual([]);
  });

  it('descarta un registro sin turno asociado por error a un ejercicio de un turno', async () => {
    const { pool } = fakePool([
      { rows: [] },
      {
        rows: [
          dayRow('casa', { planned: true, log_id: LOG_LEGACY, ...exerciseFields(EX_A, 'Sentado') }),
          dayRow('manana'),
          dayRow('tarde'),
          dayRow('noche'),
        ],
      },
      { rows: [logRow(LOG_LEGACY, null, EX_A, 'Sentado')] },
    ]);
    const day = await createPlanRepository(pool).getDay(USER, PET, DATE);

    expect(day?.shifts[0]?.entries[0]?.log).toBeNull();
  });

  it('si falla una sentencia deshace la transacción, libera la conexión y relanza el error', async () => {
    const failure = new Error('fallo simulado');
    const { pool, statements, release } = fakePool([{ rows: [] }, failure]);

    await expect(createPlanRepository(pool).getDay(USER, PET, DATE)).rejects.toBe(failure);
    expect(controlStatements(statements)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
