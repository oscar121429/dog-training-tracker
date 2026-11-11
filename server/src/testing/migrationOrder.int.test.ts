import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  appliedMigrationNames,
  listMigrations,
  restoreMigrations,
  withMigrationReverted,
} from './migrationOrder.js';
import { closeTestPool, openTestPool } from './openTestPool.js';
import { resetTestDatabase } from './testDatabase.js';

// Contra PostgreSQL de pruebas (openTestPool + guardas de migrateTestDatabase). Demuestra que revertir una
// migración intermedia no deja ninguna posterior revertida, ni siquiera cuando la prueba falla.

const UNIFY = '1793700000000_unify-plan-across-shifts';
const PHOTOS = '1793800000000_create-pet-photos';

describe(
  'restauración del estado de migraciones (PostgreSQL de pruebas)',
  { timeout: 90_000 },
  () => {
    let pool: pg.Pool;

    beforeAll(async () => {
      pool = await openTestPool();
    });
    beforeEach(async () => {
      await resetTestDatabase(pool);
      await restoreMigrations(pool);
    });
    afterAll(async () => {
      try {
        await resetTestDatabase(pool);
        await restoreMigrations(pool);
      } finally {
        await closeTestPool(pool);
      }
    });

    it('antes de empezar están aplicadas todas las migraciones del proyecto', async () => {
      expect(await appliedMigrationNames(pool)).toEqual(expect.arrayContaining(listMigrations()));
    });

    it('revertir una migración intermedia revierte antes las posteriores y las restaura todas después', async () => {
      let duringUnify: string[] = [];
      await withMigrationReverted(pool, UNIFY, async () => {
        duringUnify = await appliedMigrationNames(pool);
      });
      // Dentro: ni la migración ni las posteriores (fotografías) estaban aplicadas.
      expect(duringUnify).not.toContain(UNIFY);
      expect(duringUnify).not.toContain(PHOTOS);
      // Fuera: todo restaurado y en el mismo orden.
      const after = await appliedMigrationNames(pool);
      expect(after).toEqual(expect.arrayContaining(listMigrations()));
      expect(after.indexOf(UNIFY)).toBeLessThan(after.indexOf(PHOTOS));
      expect(
        (await pool.query(`SELECT to_regclass('public.pet_photos') AS t`)).rows[0]?.t,
      ).not.toBeNull();
    });

    it('si la prueba FALLA, las migraciones se restauran igualmente y el error original se conserva', async () => {
      await expect(
        withMigrationReverted(pool, UNIFY, async () => {
          throw new Error('fallo forzado de la prueba');
        }),
      ).rejects.toThrow('fallo forzado de la prueba');
      const after = await appliedMigrationNames(pool);
      expect(after).toEqual(expect.arrayContaining(listMigrations()));
      expect(after).toContain(UNIFY);
      expect(after).toContain(PHOTOS);
    });

    it('revertir la última migración también se restaura (sin posteriores que tocar)', async () => {
      await withMigrationReverted(pool, PHOTOS, async () => {
        expect(await appliedMigrationNames(pool)).not.toContain(PHOTOS);
      });
      expect(await appliedMigrationNames(pool)).toContain(PHOTOS);
    });
  },
);
