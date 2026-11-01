import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Comprueba el CONTENIDO de la migración add-training-shifts leyendo el SQL (sin base de datos y sin
// aplicar nada): tablas, restricciones, relleno de exercise_id, índices, turnos de las mascotas
// existentes y reversión protegida.
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');
const FILE = '1793600000000_add-training-shifts.sql';
const SQL = readFileSync(path.join(MIGRATIONS_DIR, FILE), 'utf8');
const [UP = '', DOWN = ''] = SQL.split('-- Down Migration');

// Sin comentarios, en una sola línea y con espacios normalizados.
const code = (sql: string): string =>
  sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join(' ')
    .replace(/\s+/g, ' ');
const UP_CODE = code(UP);
const DOWN_CODE = code(DOWN);

// Texto de una sentencia CREATE TABLE o ALTER (hasta su ';' de cierre aproximado).
const section = (sql: string, start: string, end: string): string => {
  const from = sql.indexOf(start);
  const to = sql.indexOf(end, from);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return sql.slice(from, to);
};

const SHIFT_LIST = "('casa', 'manana', 'tarde', 'noche')";

describe('migración add-training-shifts: ordenación y estructura', () => {
  it('es posterior a mascotas, ejercicios y registros (y ya no la más reciente: la sigue unify-plan-across-shifts)', () => {
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql'))
      .sort();
    const at = (name: string) => files.indexOf(name);
    expect(at(FILE)).toBeGreaterThanOrEqual(0);
    expect(at('1793300000000_create-pets.sql')).toBeGreaterThanOrEqual(0);
    expect(at('1793300000000_create-pets.sql')).toBeLessThan(at(FILE));
    expect(at('1793400000000_create-exercises.sql')).toBeLessThan(at(FILE));
    expect(at('1793500000000_create-training-logs.sql')).toBeLessThan(at(FILE));
  });

  it('el timestamp del nombre es numérico, único y mayor que el de las migraciones anteriores', () => {
    const stamps = readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql'))
      .map((name) => Number(name.split('_')[0]));
    const own = Number(FILE.split('_')[0]);
    expect(Number.isInteger(own)).toBe(true);
    expect(Math.max(...stamps.filter((stamp) => stamp <= own))).toBe(own);
    expect(stamps.filter((stamp) => stamp === own)).toHaveLength(1);
  });

  it('tiene secciones up y down', () => {
    expect(SQL.startsWith('-- Up Migration')).toBe(true);
    expect(SQL).toContain('-- Down Migration');
    expect(UP.length).toBeGreaterThan(0);
    expect(DOWN.length).toBeGreaterThan(0);
  });

  it('el up no elimina datos ni objetos existentes salvo la FK simple que sustituye', () => {
    expect(UP_CODE).not.toMatch(/DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM/i);
    const drops = [...UP_CODE.matchAll(/DROP (CONSTRAINT|INDEX) [\w. ]+/g)].map((m) => m[0]);
    expect(drops).toEqual(['DROP CONSTRAINT training_logs_level_id_fkey']);
    expect(UP_CODE).not.toContain('CASCADE;');
  });
});

describe('migración add-training-shifts: pet_training_shifts', () => {
  const table = section(
    UP_CODE,
    'CREATE TABLE public.pet_training_shifts',
    'CREATE TABLE public.pet_plan_items',
  );

  it('guarda mascota, propietario, turno, estado y fecha de actualización', () => {
    for (const column of [
      'pet_id uuid NOT NULL',
      'user_id uuid NOT NULL',
      'shift text NOT NULL',
      'enabled boolean NOT NULL DEFAULT true',
      'updated_at timestamptz NOT NULL DEFAULT now()',
    ]) {
      expect(table).toContain(column);
    }
  });

  it('es única por mascota y turno', () => {
    expect(table).toContain('PRIMARY KEY (pet_id, shift)');
  });

  it('restringe el turno a los cuatro valores válidos', () => {
    expect(table).toContain(`CHECK (shift IN ${SHIFT_LIST})`);
  });

  it('garantiza la propiedad con una FK compuesta y se elimina con la mascota', () => {
    expect(table).toContain(
      'FOREIGN KEY (pet_id, user_id) REFERENCES public.pets (id, user_id) ON DELETE CASCADE',
    );
  });
});

describe('migración add-training-shifts: pet_plan_items', () => {
  const table = section(
    UP_CODE,
    'CREATE TABLE public.pet_plan_items',
    'CREATE INDEX pet_plan_items_pet_shift_position_idx',
  );

  it('tiene las columnas pedidas', () => {
    for (const column of [
      'id uuid PRIMARY KEY DEFAULT gen_random_uuid()',
      'user_id uuid NOT NULL',
      'pet_id uuid NOT NULL',
      'shift text NOT NULL',
      'exercise_id uuid NOT NULL',
      'position smallint NOT NULL',
      'created_at timestamptz NOT NULL DEFAULT now()',
    ]) {
      expect(table).toContain(column);
    }
  });

  it('restringe el turno a los cuatro valores válidos', () => {
    expect(table).toContain(`CHECK (shift IN ${SHIFT_LIST})`);
  });

  it('un ejercicio solo puede estar una vez en cada turno de una mascota', () => {
    expect(table).toContain('UNIQUE (pet_id, shift, exercise_id)');
    // No se impide el mismo ejercicio en varios turnos: la unicidad incluye el turno.
    expect(table).not.toMatch(/UNIQUE \((pet_id, )?exercise_id\)/);
  });

  it('refuerza el máximo de 30 ejercicios por turno en la base de datos', () => {
    expect(table).toContain('CHECK (position BETWEEN 0 AND 29)');
    expect(table).toContain('UNIQUE (pet_id, shift, position)');
  });

  it('permite reordenar dentro de una transacción: la unicidad de posiciones es diferible', () => {
    expect(table).toContain('UNIQUE (pet_id, shift, position) DEFERRABLE INITIALLY DEFERRED');
    // El árbitro de ON CONFLICT será la restricción NO diferible.
    expect(table).not.toMatch(
      /pet_plan_items_pet_shift_exercise_key UNIQUE \(pet_id, shift, exercise_id\) DEFERRABLE/,
    );
  });

  it('referencia la mascota con su propietario y el ejercicio, ambos en cascada', () => {
    expect(table).toContain(
      'FOREIGN KEY (pet_id, user_id) REFERENCES public.pets (id, user_id) ON DELETE CASCADE',
    );
    expect(table).toContain(
      'exercise_id uuid NOT NULL REFERENCES public.exercises (id) ON DELETE CASCADE',
    );
  });

  it('no tiene ninguna relación con training_logs: quitar un ejercicio del plan no toca el historial', () => {
    expect(table).not.toContain('training_logs');
    expect(table).not.toContain('exercise_levels');
  });

  it('indexa el orden por turno y la búsqueda por ejercicio', () => {
    expect(UP_CODE).toContain(
      'CREATE INDEX pet_plan_items_pet_shift_position_idx ON public.pet_plan_items (pet_id, shift, position)',
    );
    expect(UP_CODE).toContain(
      'CREATE INDEX pet_plan_items_exercise_id_idx ON public.pet_plan_items (exercise_id)',
    );
  });
});

describe('migración add-training-shifts: training_logs', () => {
  it('añade exercise_id nulable, lo rellena con la relación real y solo después lo hace obligatorio', () => {
    const add = UP_CODE.indexOf('ALTER TABLE public.training_logs ADD COLUMN exercise_id uuid;');
    const fill = UP_CODE.indexOf('SET exercise_id = l.exercise_id');
    const verify = UP_CODE.indexOf('IF unmatched > 0 THEN');
    const notNull = UP_CODE.indexOf(
      'ALTER TABLE public.training_logs ALTER COLUMN exercise_id SET NOT NULL',
    );
    expect(add).toBeGreaterThanOrEqual(0);
    expect(add).toBeLessThan(fill);
    expect(fill).toBeLessThan(verify);
    expect(verify).toBeLessThan(notNull);
    expect(UP_CODE).toContain('FROM public.exercise_levels l WHERE l.id = t.level_id');
  });

  it('el relleno solo escribe exercise_id: conserva el resto de datos del registro', () => {
    const update = section(UP_CODE, 'UPDATE public.training_logs t', 'SELECT count(*)');
    // La cláusula SET (hasta FROM) asigna únicamente exercise_id.
    const setClause = update.slice(update.indexOf(' SET ') + 5, update.indexOf(' FROM '));
    expect(setClause).toBe('exercise_id = l.exercise_id');
    // Y solo hay una sentencia UPDATE sobre training_logs en todo el up.
    expect([...UP_CODE.matchAll(/UPDATE public\.training_logs/g)]).toHaveLength(1);
  });

  it('falla con un error claro si algún registro no se puede relacionar, sin borrar nada', () => {
    expect(UP_CODE).toContain(
      'SELECT count(*) INTO unmatched FROM public.training_logs WHERE exercise_id IS NULL',
    );
    expect(UP_CODE).toContain('RAISE EXCEPTION');
    expect(UP_CODE).toContain('no se pueden relacionar con un ejercicio');
  });

  it('añade la clave única (id, exercise_id) a exercise_levels', () => {
    expect(UP_CODE).toContain(
      'ALTER TABLE public.exercise_levels ADD CONSTRAINT exercise_levels_id_exercise_id_key UNIQUE (id, exercise_id)',
    );
  });

  it('sustituye la FK simple del nivel por una compuesta (nivel, ejercicio) con NO ACTION', () => {
    expect(UP_CODE).toContain(
      'ADD CONSTRAINT training_logs_level_exercise_fkey FOREIGN KEY (level_id, exercise_id) REFERENCES public.exercise_levels (id, exercise_id) ON DELETE NO ACTION',
    );
    expect(UP_CODE).toContain(
      'ALTER TABLE public.training_logs DROP CONSTRAINT training_logs_level_id_fkey',
    );
    // La nueva se crea antes de retirar la anterior, para no dejar un instante sin protección.
    expect(UP_CODE.indexOf('ADD CONSTRAINT training_logs_level_exercise_fkey')).toBeLessThan(
      UP_CODE.indexOf('DROP CONSTRAINT training_logs_level_id_fkey'),
    );
    // Sigue sin haber ninguna cascada ni borrado de registros desde el nivel o el ejercicio.
    expect(UP_CODE).not.toMatch(
      /exercise_levels \(id, exercise_id\) ON DELETE (CASCADE|SET NULL|SET DEFAULT)/,
    );
  });

  it('añade shift NULABLE con los cuatro valores válidos y sin valor por defecto', () => {
    expect(UP_CODE).toContain('ALTER TABLE public.training_logs ADD COLUMN shift text;');
    expect(UP_CODE).toContain(
      `ADD CONSTRAINT training_logs_shift_check CHECK (shift IS NULL OR shift IN ${SHIFT_LIST})`,
    );
    expect(UP_CODE).not.toMatch(/ADD COLUMN shift text (NOT NULL|DEFAULT)/);
  });

  it('no asigna ningún turno a los registros existentes', () => {
    expect(UP_CODE).not.toMatch(/UPDATE public\.training_logs[^;]*shift/);
    expect(UP_CODE).not.toMatch(/SET shift/);
  });

  it('crea el índice único PARCIAL: una puntuación por mascota, ejercicio, fecha y turno con turno', () => {
    expect(UP_CODE).toContain(
      'CREATE UNIQUE INDEX training_logs_shift_slot_key ON public.training_logs (pet_id, exercise_id, trained_on, shift) WHERE shift IS NOT NULL',
    );
    // Es el único índice único de training_logs (los registros sin turno siguen pudiendo repetirse).
    expect([...UP_CODE.matchAll(/CREATE UNIQUE INDEX/g)]).toHaveLength(1);
  });

  it('indexa la consulta diaria y el último nivel utilizado por mascota y ejercicio', () => {
    expect(UP_CODE).toContain(
      'CREATE INDEX training_logs_pet_day_idx ON public.training_logs (pet_id, trained_on, shift)',
    );
    expect(UP_CODE).toContain(
      'CREATE INDEX training_logs_pet_exercise_recent_idx ON public.training_logs (pet_id, exercise_id, trained_on DESC, created_at DESC)',
    );
  });
});

describe('migración add-training-shifts: mascotas existentes', () => {
  it('crea los cuatro turnos activos para cada mascota existente, sin elementos de plan', () => {
    expect(UP_CODE).toContain(
      "INSERT INTO public.pet_training_shifts (pet_id, user_id, shift, enabled) SELECT p.id, p.user_id, s.shift, true FROM public.pets p CROSS JOIN (VALUES ('casa'), ('manana'), ('tarde'), ('noche')) AS s (shift) ON CONFLICT (pet_id, shift) DO NOTHING",
    );
    expect(UP_CODE).not.toContain('INSERT INTO public.pet_plan_items');
  });

  it('se ejecuta después de crear la tabla de turnos', () => {
    expect(UP_CODE.indexOf('CREATE TABLE public.pet_training_shifts')).toBeLessThan(
      UP_CODE.indexOf('INSERT INTO public.pet_training_shifts'),
    );
  });
});

describe('migración add-training-shifts: reversión protegida', () => {
  it('bloquea las tablas antes de comprobar y comprueba antes de borrar nada', () => {
    const lock = DOWN_CODE.indexOf('LOCK TABLE');
    const raise = DOWN_CODE.indexOf('RAISE EXCEPTION');
    const firstChange = DOWN_CODE.indexOf('ALTER TABLE public.training_logs ADD CONSTRAINT');
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(raise);
    expect(raise).toBeLessThan(firstChange);
    for (const table of ['pet_plan_items', 'pet_training_shifts', 'training_logs']) {
      expect(DOWN_CODE).toContain(`LOCK TABLE public.${table} IN ACCESS EXCLUSIVE MODE`);
    }
  });

  it('se niega a revertir si hay elementos del plan, turnos desactivados o registros con turno', () => {
    expect(DOWN_CODE).toContain('EXISTS (SELECT 1 FROM public.pet_plan_items)');
    expect(DOWN_CODE).toContain('SELECT 1 FROM public.pet_training_shifts WHERE enabled = false');
    expect(DOWN_CODE).toContain('SELECT 1 FROM public.training_logs WHERE shift IS NOT NULL');
    expect([...DOWN_CODE.matchAll(/RAISE EXCEPTION/g)]).toHaveLength(3);
    for (const message of [
      'contiene elementos del plan',
      'turnos desactivados',
      'registros asociados a un turno',
    ]) {
      expect(DOWN_CODE).toContain(message);
    }
  });

  it('no usa CASCADE ni borra registros de entrenamiento', () => {
    expect(DOWN_CODE).not.toContain('CASCADE');
    expect(DOWN_CODE).not.toMatch(
      /DELETE FROM|TRUNCATE|DROP TABLE IF EXISTS public\.training_logs/,
    );
    const dropped = [...DOWN_CODE.matchAll(/DROP TABLE IF EXISTS ([\w.]+)/g)].map((m) => m[1]);
    expect(dropped).toEqual(['public.pet_plan_items', 'public.pet_training_shifts']);
  });

  it('restablece la FK simple del nivel antes de retirar la compuesta y las columnas', () => {
    const restore = DOWN_CODE.indexOf(
      'ADD CONSTRAINT training_logs_level_id_fkey FOREIGN KEY (level_id) REFERENCES public.exercise_levels (id) ON DELETE NO ACTION',
    );
    const dropComposite = DOWN_CODE.indexOf(
      'DROP CONSTRAINT IF EXISTS training_logs_level_exercise_fkey',
    );
    const dropShift = DOWN_CODE.indexOf('DROP COLUMN IF EXISTS shift');
    const dropExercise = DOWN_CODE.indexOf('DROP COLUMN IF EXISTS exercise_id');
    expect(restore).toBeGreaterThanOrEqual(0);
    expect(restore).toBeLessThan(dropComposite);
    expect(dropComposite).toBeLessThan(dropShift);
    expect(dropShift).toBeLessThan(dropExercise);
  });

  it('deshace todo lo que añadió el up: índices, restricciones, columnas y clave única', () => {
    for (const statement of [
      'DROP INDEX IF EXISTS public.training_logs_pet_exercise_recent_idx',
      'DROP INDEX IF EXISTS public.training_logs_pet_day_idx',
      'DROP INDEX IF EXISTS public.training_logs_shift_slot_key',
      'DROP CONSTRAINT IF EXISTS training_logs_shift_check',
      'DROP CONSTRAINT IF EXISTS exercise_levels_id_exercise_id_key',
    ]) {
      expect(DOWN_CODE).toContain(statement);
    }
  });
});
