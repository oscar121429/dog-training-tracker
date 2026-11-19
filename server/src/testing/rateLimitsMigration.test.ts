import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Comprobaciones ESTÁTICAS de la migración de contadores de límites (no se conecta a ninguna base de datos).

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const FILE = '1793900000000_create-rate-limits.sql';
const SQL = readFileSync(join(DIR, FILE), 'utf8').replace(/\r\n/g, '\n');
const [UP, DOWN] = SQL.split('-- Down Migration') as [string, string];
const flat = (value: string) => value.replace(/--.*$/gm, '').replace(/\s+/g, ' ');

describe('migración create-rate-limits', () => {
  it('tiene secciones up y down y es aditiva (solo crea)', () => {
    expect(UP.startsWith('-- Up Migration')).toBe(true);
    expect(flat(UP)).not.toMatch(/ALTER TABLE|DROP |DELETE FROM|UPDATE public|TRUNCATE|INSERT/i);
    expect(flat(UP)).toContain('CREATE TABLE public.rate_limits');
  });

  it('una fila por clave (clave primaria) y la clave es un hash de 32 bytes', () => {
    const up = flat(UP);
    expect(up).toContain('key_hash bytea PRIMARY KEY');
    expect(up).toContain('octet_length(key_hash) = 32');
  });

  it('el contador nunca es negativo y la ventana no admite nulos', () => {
    const up = flat(UP);
    expect(up).toContain('hits integer NOT NULL');
    expect(up).toContain('CHECK (hits >= 0)');
    expect(up).toContain('reset_at timestamptz NOT NULL');
  });

  it('indexa reset_at para la limpieza de filas caducadas', () => {
    expect(flat(UP)).toContain(
      'CREATE INDEX rate_limits_reset_at_idx ON public.rate_limits (reset_at)',
    );
  });

  it('no guarda IP ni correo: ninguna columna de identificación en claro', () => {
    const up = flat(UP);
    expect(up).not.toMatch(/\b(ip|email|address|user_id)\b\s+(text|inet|citext|varchar|uuid)/i);
  });

  it('el down solo borra esta tabla y no usa CASCADE', () => {
    const down = flat(DOWN);
    expect(down).toContain('DROP TABLE IF EXISTS public.rate_limits');
    expect(down).not.toMatch(/CASCADE\s*;/i);
    expect(down).not.toMatch(/DROP TABLE IF EXISTS public\.(users|sessions|pets)/);
  });
});
