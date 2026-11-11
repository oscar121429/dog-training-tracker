import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Comprobaciones ESTÁTICAS de la migración de fotografías (no se conecta a ninguna base de datos).

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const FILE = '1793800000000_create-pet-photos.sql';
const SQL = readFileSync(join(DIR, FILE), 'utf8').replace(/\r\n/g, '\n');
const [UP, DOWN] = SQL.split('-- Down Migration') as [string, string];
const flat = (value: string) => value.replace(/--.*$/gm, '').replace(/\s+/g, ' ');

describe('migración create-pet-photos', () => {
  it('tiene secciones up y down y es aditiva (solo crea)', () => {
    expect(UP.startsWith('-- Up Migration')).toBe(true);
    expect(flat(UP)).not.toMatch(/ALTER TABLE|DROP |DELETE FROM|UPDATE public|TRUNCATE/i);
    expect(flat(UP)).toContain('CREATE TABLE public.pet_photos');
  });

  it('una fotografía por mascota y propiedad garantizada por clave foránea compuesta', () => {
    const up = flat(UP);
    expect(up).toContain('pet_id uuid PRIMARY KEY');
    expect(up).toContain(
      'FOREIGN KEY (pet_id, user_id) REFERENCES public.pets (id, user_id) ON DELETE CASCADE',
    );
  });

  it('repite como CHECK los límites de la aplicación', () => {
    const up = flat(UP);
    expect(up).toContain("content_type IN ('image/jpeg', 'image/png', 'image/webp')");
    expect(up).toContain('byte_size <= 524288');
    expect(up).toContain('byte_size = octet_length(data)');
    expect(up).toContain('width BETWEEN 64 AND 1024 AND height = width');
  });

  it('el down no borra datos: se niega si hay fotografías y no usa CASCADE', () => {
    const down = flat(DOWN);
    expect(down).toContain('RAISE EXCEPTION');
    expect(down).toContain('LOCK TABLE public.pet_photos IN ACCESS EXCLUSIVE MODE');
    expect(down).toContain('DROP TABLE IF EXISTS public.pet_photos');
    expect(down).not.toMatch(/CASCADE\s*;/i);
    expect(down).not.toMatch(/DROP TABLE IF EXISTS public\.pets/);
  });
});
