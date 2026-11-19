import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Comprueba el CONTENIDO de la migración unify-plan-across-shifts leyendo el SQL (sin base de datos y
// sin aplicar nada): plan común, comprobación del máximo de 30 antes de tocar datos, colapso
// determinista, nuevas restricciones, down seguro y que no se toca el historial ni los turnos.
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');
const FILE = '1793700000000_unify-plan-across-shifts.sql';
const SQL = readFileSync(path.join(MIGRATIONS_DIR, FILE), 'utf8');
const [UP = '', DOWN = ''] = SQL.split('-- Down Migration');

// Sin comentarios, en una sola línea y con espacios normalizados.
const code = (sql: string): string =>
  sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join(' ')
    .replace(/\s+/g, ' ');
const UP_CODE = code(UP).trim();
const DOWN_CODE = code(DOWN).trim();

describe('migración unify-plan-across-shifts: ordenación', () => {
  it('es posterior a la de los turnos y anterior a la de las fotografías', () => {
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql'))
      .sort();
    expect(files.indexOf(FILE)).toBeGreaterThanOrEqual(0);
    // Migraciones posteriores (fotografías de mascotas, contadores de límites) pueden venir después.
    expect(files.filter((name) => name > FILE)).toEqual([
      '1793800000000_create-pet-photos.sql',
      '1793900000000_create-rate-limits.sql',
    ]);
    expect(files.indexOf('1793600000000_add-training-shifts.sql')).toBeGreaterThanOrEqual(0);
    expect(files.indexOf('1793600000000_add-training-shifts.sql')).toBeLessThan(
      files.indexOf(FILE),
    );
  });

  it('el timestamp es numérico, único y mayor que el de todas las anteriores', () => {
    const stamps = readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql'))
      .map((name) => Number(name.split('_')[0]));
    const own = Number(FILE.split('_')[0]);
    expect(Number.isInteger(own)).toBe(true);
    expect(Math.max(...stamps.filter((stamp) => stamp <= own))).toBe(own);
    expect(stamps.filter((stamp) => stamp === own)).toHaveLength(1);
  });

  it('tiene secciones up y down y empieza por el marcador de up', () => {
    expect(SQL.startsWith('-- Up Migration')).toBe(true);
    expect(SQL).toContain('-- Down Migration');
    expect(UP_CODE.length).toBeGreaterThan(0);
    expect(DOWN_CODE.length).toBeGreaterThan(0);
  });
});

describe('migración unify-plan-across-shifts: up', () => {
  it('bloquea la tabla del plan antes de transformarla', () => {
    expect(UP_CODE).toMatch(/^LOCK TABLE public\.pet_plan_items IN ACCESS EXCLUSIVE MODE;/);
  });

  it('comprueba el máximo de 30 ejercicios distintos por mascota ANTES de modificar nada y falla', () => {
    const check = UP_CODE.indexOf('HAVING count(DISTINCT exercise_id) > 30');
    expect(check).toBeGreaterThan(0);
    expect(UP_CODE).toContain('RAISE EXCEPTION');
    for (const mutation of ['DROP CONSTRAINT', 'DELETE FROM', 'UPDATE public', 'DROP COLUMN']) {
      expect(UP_CODE.indexOf(mutation)).toBeGreaterThan(check);
    }
  });

  it('colapsa quedándose con una fila por mascota y ejercicio, la de menor posición', () => {
    expect(UP_CODE).toContain('PARTITION BY pet_id, exercise_id');
    expect(UP_CODE).toContain('ORDER BY position, array_position(ARRAY[');
    expect(UP_CODE).toContain("'casa', 'manana', 'tarde', 'noche'");
    expect(UP_CODE).toContain('copy_rank > 1');
  });

  it('renumera de 0 a n-1 por mascota con el mismo criterio determinista', () => {
    expect(UP_CODE).toContain('PARTITION BY pet_id ORDER BY position');
    expect(UP_CODE).toContain('- 1)::smallint AS new_position');
    expect(UP_CODE).toMatch(/created_at, id\s*\) - 1\)/);
  });

  it('elimina la columna shift y retira las restricciones e índice por turno', () => {
    expect(UP_CODE).toContain('DROP CONSTRAINT pet_plan_items_pet_shift_exercise_key');
    expect(UP_CODE).toContain('DROP CONSTRAINT pet_plan_items_pet_shift_position_key');
    expect(UP_CODE).toContain('DROP INDEX public.pet_plan_items_pet_shift_position_idx');
    expect(UP_CODE).toContain('ALTER TABLE public.pet_plan_items DROP COLUMN shift');
  });

  it('el colapso y la renumeración ocurren con las restricciones antiguas ya retiradas y antes de las nuevas', () => {
    const drop = UP_CODE.indexOf('DROP CONSTRAINT pet_plan_items_pet_shift_position_key');
    const del = UP_CODE.indexOf('DELETE FROM public.pet_plan_items');
    const renumber = UP_CODE.indexOf('SET position = ranked.new_position');
    const dropColumn = UP_CODE.indexOf('DROP COLUMN shift');
    const addUnique = UP_CODE.indexOf('ADD CONSTRAINT pet_plan_items_pet_exercise_key');
    expect(drop).toBeLessThan(del);
    expect(del).toBeLessThan(renumber);
    expect(renumber).toBeLessThan(dropColumn);
    expect(dropColumn).toBeLessThan(addUnique);
  });

  it('añade un ejercicio una vez por mascota y posición única por mascota (diferible)', () => {
    expect(UP_CODE).toContain(
      'ADD CONSTRAINT pet_plan_items_pet_exercise_key UNIQUE (pet_id, exercise_id)',
    );
    expect(UP_CODE).toContain(
      'ADD CONSTRAINT pet_plan_items_pet_position_key UNIQUE (pet_id, position) DEFERRABLE INITIALLY DEFERRED',
    );
    expect(UP_CODE).toContain(
      'CREATE INDEX pet_plan_items_pet_position_idx ON public.pet_plan_items (pet_id, position)',
    );
  });

  it('conserva el CHECK de posición 0..29 (no lo toca)', () => {
    expect(UP_CODE).not.toContain('pet_plan_items_position_check');
  });
});

describe('migración unify-plan-across-shifts: no toca historial ni turnos', () => {
  it.each([
    ['up', UP_CODE],
    ['down', DOWN_CODE],
  ])('%s: solo opera sobre pet_plan_items', (_name, sql) => {
    expect(sql).not.toContain('training_logs');
    expect(sql).not.toContain('pet_training_shifts');
    expect(sql).not.toContain('exercise_levels');
    expect(sql).not.toMatch(/DROP TABLE/);
    expect(sql).not.toMatch(/TRUNCATE/);
  });

  it.each([
    ['up', UP_CODE],
    ['down', DOWN_CODE],
  ])('%s: nunca usa CASCADE', (_name, sql) => {
    expect(sql).not.toMatch(/\bCASCADE\b/i);
  });

  it('solo borra filas del plan duplicadas (DELETE únicamente sobre pet_plan_items)', () => {
    const deletes = UP_CODE.match(/DELETE FROM [\w.]+/g) ?? [];
    expect(deletes).toEqual(['DELETE FROM public.pet_plan_items']);
    expect(DOWN_CODE).not.toContain('DELETE');
  });
});

describe('migración unify-plan-across-shifts: down seguro', () => {
  it('bloquea la tabla y no destruye datos', () => {
    expect(DOWN_CODE).toMatch(/^LOCK TABLE public\.pet_plan_items IN ACCESS EXCLUSIVE MODE;/);
    expect(DOWN_CODE).not.toContain('DELETE');
    expect(DOWN_CODE).not.toContain('RAISE EXCEPTION');
  });

  it('copia la lista común a los cuatro turnos (casa conserva las filas) con el mismo orden', () => {
    expect(DOWN_CODE).toContain("UPDATE public.pet_plan_items SET shift = 'casa'");
    expect(DOWN_CODE).toContain("VALUES ('manana'), ('tarde'), ('noche')");
    expect(DOWN_CODE).toContain("WHERE i.shift = 'casa'");
    expect(DOWN_CODE).toContain('i.position');
  });

  it('restablece el esquema por turno con los mismos nombres para que el down anterior funcione', () => {
    expect(DOWN_CODE).toContain('ADD COLUMN shift text');
    expect(DOWN_CODE).toContain('ALTER COLUMN shift SET NOT NULL');
    expect(DOWN_CODE).toContain(
      "ADD CONSTRAINT pet_plan_items_shift_check CHECK (shift IN ('casa', 'manana', 'tarde', 'noche'))",
    );
    expect(DOWN_CODE).toContain(
      'ADD CONSTRAINT pet_plan_items_pet_shift_exercise_key UNIQUE (pet_id, shift, exercise_id)',
    );
    expect(DOWN_CODE).toContain(
      'ADD CONSTRAINT pet_plan_items_pet_shift_position_key UNIQUE (pet_id, shift, position) DEFERRABLE INITIALLY DEFERRED',
    );
    expect(DOWN_CODE).toContain(
      'CREATE INDEX pet_plan_items_pet_shift_position_idx ON public.pet_plan_items (pet_id, shift, position)',
    );
  });

  it('retira las restricciones nuevas antes de copiar filas', () => {
    expect(DOWN_CODE.indexOf('DROP CONSTRAINT pet_plan_items_pet_exercise_key')).toBeLessThan(
      DOWN_CODE.indexOf('INSERT INTO public.pet_plan_items'),
    );
    expect(DOWN_CODE.indexOf('DROP CONSTRAINT pet_plan_items_pet_position_key')).toBeLessThan(
      DOWN_CODE.indexOf('INSERT INTO public.pet_plan_items'),
    );
  });
});

describe('migración unify-plan-across-shifts: documentación de la pérdida de información', () => {
  it('declara que la reversión es aproximada y qué se pierde al unificar', () => {
    expect(SQL).toContain('REVERSIÓN APROXIMADA, no exacta');
    expect(SQL).toContain('en qué turnos concretos estaba cada ejercicio');
    expect(SQL).toContain('el orden propio de cada turno');
    expect(SQL).toContain('Es configuración, no historial');
  });
});
