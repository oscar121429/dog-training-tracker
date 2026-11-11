import { describe, expect, it } from 'vitest';
import { laterAppliedMigrations, listMigrations } from './migrationOrder.js';

// Orden de las migraciones (sin base de datos): qué hay que revertir antes de revertir una concreta.

describe('laterAppliedMigrations', () => {
  const all = ['1_a', '2_b', '3_c', '4_d'];

  it('devuelve las posteriores aplicadas, de la más reciente a la más antigua', () => {
    expect(laterAppliedMigrations(all, ['1_a', '2_b', '3_c', '4_d'], '2_b')).toEqual([
      '4_d',
      '3_c',
    ]);
  });

  it('ignora las posteriores que no están aplicadas y la propia migración', () => {
    expect(laterAppliedMigrations(all, ['1_a', '2_b', '4_d'], '2_b')).toEqual(['4_d']);
    expect(laterAppliedMigrations(all, ['1_a', '2_b'], '2_b')).toEqual([]);
  });

  it('la última migración no tiene posteriores', () => {
    expect(laterAppliedMigrations(all, all, '4_d')).toEqual([]);
  });
});

describe('listMigrations', () => {
  it('lista las migraciones del proyecto en orden cronológico, con las de fotografías al final', () => {
    const names = listMigrations();
    expect([...names].sort()).toEqual(names);
    expect(names).toContain('1793800000000_create-pet-photos');
    expect(names.indexOf('1793700000000_unify-plan-across-shifts')).toBeLessThan(
      names.indexOf('1793800000000_create-pet-photos'),
    );
  });
});
