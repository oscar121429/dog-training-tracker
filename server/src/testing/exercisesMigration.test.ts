import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EXERCISE_CATEGORIES, EXERCISE_DIFFICULTIES } from '@dog-training/shared';
import { describe, expect, it } from 'vitest';

// Comprueba el CONTENIDO de la migración create-exercises leyendo el SQL (sin base de datos): el
// catálogo inicial, sus límites y la reversión protegida. No ejecuta nada.
const SQL = readFileSync(
  path.resolve(import.meta.dirname, '../../migrations/1793400000000_create-exercises.sql'),
  'utf8',
);
const [UP = '', DOWN = ''] = SQL.split('-- Down Migration');

const literal = "'((?:[^']|'')*)'";
const unquote = (value: string): string => value.replace(/''/g, "'");

const exerciseRows = [
  ...UP.slice(
    UP.indexOf('INSERT INTO public.exercises'),
    UP.indexOf('INSERT INTO public.exercise_levels'),
  ).matchAll(new RegExp(`\\('([a-z-]+)', '([a-z]+)', (\\d+), ${literal},\\s*${literal}\\)`, 'g')),
].map((m) => ({
  slug: m[1] ?? '',
  category: m[2] ?? '',
  position: Number(m[3]),
  name: unquote(m[4] ?? ''),
  description: unquote(m[5] ?? ''),
}));

const levelRows = [
  ...UP.slice(UP.indexOf('INSERT INTO public.exercise_levels')).matchAll(
    new RegExp(`\\('([a-z-]+)', '([a-z]+)',\\s*${literal},\\s*${literal}\\)`, 'g'),
  ),
].map((m) => ({
  slug: m[1] ?? '',
  difficulty: m[2] ?? '',
  instructions: unquote(m[3] ?? ''),
  successCriteria: unquote(m[4] ?? ''),
}));

describe('migración create-exercises: catálogo inicial', () => {
  it('tiene tres ejercicios en cada una de las cinco categorías', () => {
    expect(exerciseRows).toHaveLength(15);
    for (const category of EXERCISE_CATEGORIES) {
      expect(exerciseRows.filter((row) => row.category === category)).toHaveLength(3);
    }
  });

  it('incluye los ejercicios pedidos de cada categoría', () => {
    const slugs = exerciseRows.map((row) => row.slug);
    expect(slugs).toEqual(
      expect.arrayContaining([
        ...['sentado', 'quieto', 'llamada'],
        ...['caminar-sin-tirar', 'atencion-en-paseo', 'cambio-de-direccion'],
        ...['separaciones-breves', 'permanecer-tranquilo', 'tiempo-a-solas'],
        ...['soltar-objetos', 'inhibir-mordisqueo', 'redirigir-a-juguetes'],
        ...['habituacion-personas', 'habituacion-perros', 'habituacion-entornos'],
      ]),
    );
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('cada ejercicio tiene exactamente los tres niveles, de fácil a avanzado', () => {
    expect(levelRows).toHaveLength(45);
    for (const { slug } of exerciseRows) {
      expect(levelRows.filter((row) => row.slug === slug).map((row) => row.difficulty)).toEqual([
        ...EXERCISE_DIFFICULTIES,
      ]);
    }
    for (const { slug } of levelRows) expect(exerciseRows.map((r) => r.slug)).toContain(slug);
  });

  it('respeta los límites de la base de datos y no tiene textos vacíos', () => {
    for (const row of exerciseRows) {
      expect(row.name.length).toBeGreaterThan(0);
      expect(row.name.length).toBeLessThanOrEqual(80);
      expect(row.name).toBe(row.name.trim());
      expect(row.description.length).toBeLessThanOrEqual(1000);
    }
    for (const row of levelRows) {
      expect(row.instructions.length).toBeGreaterThan(0);
      expect(row.instructions.length).toBeLessThanOrEqual(2000);
      expect(row.successCriteria.length).toBeGreaterThan(0);
      expect(row.successCriteria.length).toBeLessThanOrEqual(500);
    }
  });

  it('no recomienda métodos aversivos ni exposiciones bruscas', () => {
    const text = [
      ...exerciseRows.map((r) => r.description),
      ...levelRows.map((r) => r.instructions),
    ]
      .join(' ')
      .toLowerCase();
    for (const forbidden of [
      'collar de ahogo',
      'collar eléctrico',
      'pinchos',
      'golpes',
      'gritar a',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    // Los ejercicios de soledad avisan de que se avanza solo con el perro relajado.
    const soledad = exerciseRows
      .filter((row) => row.category === 'soledad')
      .map((row) => row.description.toLowerCase())
      .join(' ');
    expect(soledad).toContain('profesional de la conducta');
  });

  it('es idempotente por slug y separa predefinidos y personalizados con una restricción', () => {
    expect(UP).toContain('ON CONFLICT (slug) DO NOTHING');
    expect(UP).toContain('ON CONFLICT (exercise_id, difficulty) DO NOTHING');
    expect(UP).toContain('CHECK ((user_id IS NULL) = (slug IS NOT NULL))');
  });
});

describe('migración create-exercises: reversión', () => {
  it('se niega a revertir si hay ejercicios personalizados y no usa CASCADE', () => {
    expect(DOWN).toContain('WHERE user_id IS NOT NULL');
    expect(DOWN).toContain('RAISE EXCEPTION');
    // Sin contar los comentarios (que sí mencionan la prohibición).
    const downCode = DOWN.split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('--'))
      .join(' ');
    expect(downCode.toUpperCase()).not.toContain('CASCADE');
    expect(DOWN).toContain('DROP TABLE IF EXISTS public.exercise_levels');
    expect(DOWN).toContain('DROP TABLE IF EXISTS public.exercises');
  });
});
