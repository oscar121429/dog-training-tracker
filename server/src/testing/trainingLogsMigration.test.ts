import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Comprueba el CONTENIDO de la migración create-training-logs leyendo el SQL (sin base de datos y sin
// aplicar nada): tabla, restricciones, claves foráneas, índices y reversión protegida.
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');
const FILE = '1793500000000_create-training-logs.sql';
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

describe('migración create-training-logs: ordenación y estructura', () => {
  it('va después de las migraciones de mascotas y ejercicios y antes de la de turnos', () => {
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql'))
      .sort();
    const at = (name: string) => files.indexOf(name);
    expect(at('1793300000000_create-pets.sql')).toBeGreaterThanOrEqual(0);
    expect(at('1793400000000_create-exercises.sql')).toBeGreaterThanOrEqual(0);
    expect(at('1793600000000_add-training-shifts.sql')).toBeGreaterThanOrEqual(0);
    expect(at('1793300000000_create-pets.sql')).toBeLessThan(at(FILE));
    expect(at('1793400000000_create-exercises.sql')).toBeLessThan(at(FILE));
    expect(at(FILE)).toBeLessThan(at('1793600000000_add-training-shifts.sql'));
  });

  it('tiene secciones up y down', () => {
    expect(SQL.startsWith('-- Up Migration')).toBe(true);
    expect(SQL).toContain('-- Down Migration');
  });

  it('crea la tabla con las columnas obligatorias', () => {
    expect(UP_CODE).toContain('CREATE TABLE public.training_logs (');
    for (const column of [
      'id uuid PRIMARY KEY DEFAULT gen_random_uuid()',
      'user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE',
      'pet_id uuid NOT NULL',
      'level_id uuid NOT NULL',
      'trained_on date NOT NULL',
      'score smallint NOT NULL',
      'notes text',
      'created_at timestamptz NOT NULL DEFAULT now()',
      'updated_at timestamptz NOT NULL DEFAULT now()',
    ]) {
      expect(UP_CODE).toContain(column);
    }
  });

  it('limita la puntuación a 0-4 y las observaciones a 1.000 caracteres', () => {
    expect(UP_CODE).toContain('CHECK (score BETWEEN 0 AND 4)');
    expect(UP_CODE).toContain('CHECK (notes IS NULL OR char_length(notes) <= 1000)');
  });

  it('no impone unicidad por día: sin UNIQUE en training_logs', () => {
    const table = UP_CODE.slice(
      UP_CODE.indexOf('CREATE TABLE public.training_logs'),
      UP_CODE.indexOf('CREATE INDEX'),
    );
    expect(table.toUpperCase()).not.toContain('UNIQUE');
    expect(UP_CODE).not.toMatch(/CREATE UNIQUE INDEX/i);
  });

  it('no guarda el ejercicio aparte: se deriva del nivel', () => {
    expect(UP_CODE).not.toContain('exercise_id uuid');
  });
});

describe('migración create-training-logs: integridad referencial', () => {
  it('añade UNIQUE (id, user_id) a pets de forma aditiva', () => {
    expect(UP_CODE).toContain(
      'ALTER TABLE public.pets ADD CONSTRAINT pets_id_user_id_key UNIQUE (id, user_id)',
    );
    // No modifica ni elimina nada existente.
    expect(UP_CODE).not.toMatch(/DROP |ALTER COLUMN|DELETE FROM|UPDATE /i);
  });

  it('la mascota pertenece al usuario: FK compuesta con cascada', () => {
    expect(UP_CODE).toContain(
      'FOREIGN KEY (pet_id, user_id) REFERENCES public.pets (id, user_id) ON DELETE CASCADE',
    );
    // No hay una FK simple solo por pet_id que permita saltarse la pertenencia.
    expect(UP_CODE).not.toMatch(/pet_id uuid NOT NULL REFERENCES/);
  });

  it('el nivel referencia exercise_levels sin cascada (NO ACTION), para proteger el historial', () => {
    expect(UP_CODE).toContain(
      'FOREIGN KEY (level_id) REFERENCES public.exercise_levels (id) ON DELETE NO ACTION',
    );
    expect(UP_CODE).not.toMatch(/exercise_levels \(id\) ON DELETE (CASCADE|SET NULL|SET DEFAULT)/);
  });

  it('el usuario se elimina en cascada con sus sesiones', () => {
    expect(UP_CODE).toContain(
      'user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE',
    );
  });
});

describe('migración create-training-logs: índices', () => {
  it('indexa historial por usuario y por mascota (fecha descendente) y por nivel', () => {
    expect(UP_CODE).toContain(
      'CREATE INDEX training_logs_user_history_idx ON public.training_logs (user_id, trained_on DESC, created_at DESC, id DESC)',
    );
    expect(UP_CODE).toContain(
      'CREATE INDEX training_logs_pet_history_idx ON public.training_logs (pet_id, user_id, trained_on DESC)',
    );
    expect(UP_CODE).toContain(
      'CREATE INDEX training_logs_level_id_idx ON public.training_logs (level_id)',
    );
  });
});

describe('migración create-training-logs: reversión', () => {
  it('se niega a revertir si hay sesiones, bloqueando la tabla antes de comprobarlo', () => {
    expect(DOWN_CODE).toContain('LOCK TABLE public.training_logs IN ACCESS EXCLUSIVE MODE');
    expect(DOWN_CODE).toContain('SELECT 1 FROM public.training_logs');
    expect(DOWN_CODE).toContain('RAISE EXCEPTION');
    expect(DOWN_CODE.indexOf('LOCK TABLE')).toBeLessThan(DOWN_CODE.indexOf('RAISE EXCEPTION'));
    expect(DOWN_CODE.indexOf('RAISE EXCEPTION')).toBeLessThan(
      DOWN_CODE.indexOf('DROP TABLE IF EXISTS public.training_logs'),
    );
  });

  it('elimina solo lo que creó la fase y nunca usa CASCADE', () => {
    expect(DOWN_CODE).not.toContain('CASCADE');
    expect(DOWN_CODE).toContain('DROP TABLE IF EXISTS public.training_logs');
    expect(DOWN_CODE).toContain(
      'ALTER TABLE IF EXISTS public.pets DROP CONSTRAINT IF EXISTS pets_id_user_id_key',
    );
    // La restricción de pets se retira después de eliminar la tabla que depende de ella.
    expect(DOWN_CODE.indexOf('DROP TABLE IF EXISTS public.training_logs')).toBeLessThan(
      DOWN_CODE.indexOf('DROP CONSTRAINT IF EXISTS pets_id_user_id_key'),
    );
    const dropped = [...DOWN_CODE.matchAll(/DROP TABLE IF EXISTS ([\w.]+)/g)].map((m) => m[1]);
    expect(dropped).toEqual(['public.training_logs']);
  });
});
