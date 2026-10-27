import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTransaction } from '../db/transaction.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { createUserRepository } from './userRepository.js';

describe('userRepository (PostgreSQL de pruebas)', () => {
  let pool: pg.Pool;
  let users: ReturnType<typeof createUserRepository>;

  const countUsers = async (): Promise<number> => {
    const result = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
    return result.rows[0]?.n ?? 0;
  };

  beforeAll(async () => {
    pool = await openTestPool();
    users = createUserRepository(pool);
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('create', () => {
    it('crea el usuario y devuelve id, correo y fecha, sin el hash de la contraseña', async () => {
      const user = await users.create({ email: 'ana@example.com', passwordHash: 'hash-secreto' });

      expect(user).not.toBeNull();
      expect(user?.email).toBe('ana@example.com');
      expect(user?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(user?.createdAt).toBeInstanceOf(Date);
      expect(Object.keys(user ?? {}).sort()).toEqual(['createdAt', 'email', 'id']);
      expect(JSON.stringify(user)).not.toContain('hash-secreto');
    });

    it('guarda el hash recibido en la base de datos', async () => {
      await users.create({ email: 'ana@example.com', passwordHash: 'hash-secreto' });
      const stored = await pool.query<{ password_hash: string }>('SELECT password_hash FROM users');
      expect(stored.rows).toEqual([{ password_hash: 'hash-secreto' }]);
    });

    it('devuelve null, sin lanzar, si el correo ya existe', async () => {
      await users.create({ email: 'ana@example.com', passwordHash: 'hash-1' });
      await expect(
        users.create({ email: 'ana@example.com', passwordHash: 'hash-2' }),
      ).resolves.toBeNull();
      expect(await countUsers()).toBe(1);
    });

    it('detecta el duplicado sin distinguir mayúsculas y no cambia el hash original', async () => {
      await users.create({ email: 'ana@example.com', passwordHash: 'hash-original' });
      await expect(
        users.create({ email: 'ANA@Example.COM', passwordHash: 'hash-intruso' }),
      ).resolves.toBeNull();
      const stored = await pool.query<{ password_hash: string }>('SELECT password_hash FROM users');
      expect(stored.rows).toEqual([{ password_hash: 'hash-original' }]);
    });

    it('con dos registros simultáneos del mismo correo, exactamente uno lo consigue', async () => {
      for (let round = 0; round < 5; round += 1) {
        const email = `carrera-${round}@example.com`;
        const results = await Promise.all(
          Array.from({ length: 4 }, (_, i) => users.create({ email, passwordHash: `hash-${i}` })),
        );
        expect(results.filter((user) => user !== null)).toHaveLength(1);
      }
      expect(await countUsers()).toBe(5);
    });

    it('un conflicto dentro de una transacción no la aborta: se puede seguir y confirmar', async () => {
      await users.create({ email: 'existente@example.com', passwordHash: 'hash' });

      const created = await withTransaction(pool, async (client) => {
        const tx = createUserRepository(client);
        const duplicate = await tx.create({ email: 'existente@example.com', passwordHash: 'x' });
        const fresh = await tx.create({ email: 'nuevo@example.com', passwordHash: 'hash' });
        return { duplicate, fresh };
      });

      expect(created.duplicate).toBeNull();
      expect(created.fresh?.email).toBe('nuevo@example.com');
      expect(await countUsers()).toBe(2);
    });

    it('propaga los errores de infraestructura o de restricciones distintas a la unicidad', async () => {
      // Correo de 1 carácter: viola users_email_length_check (no es un duplicado).
      await expect(users.create({ email: 'a', passwordHash: 'hash' })).rejects.toMatchObject({
        code: '23514',
      });
      await expect(users.create({ email: 'a@b.com', passwordHash: '' })).rejects.toMatchObject({
        code: '23514',
      });
    });
  });

  describe('findCredentialsByEmail', () => {
    it('devuelve id, correo y hash del usuario', async () => {
      const created = await users.create({ email: 'ana@example.com', passwordHash: 'hash-ana' });
      const found = await users.findCredentialsByEmail('ana@example.com');
      expect(found).toEqual({
        id: created?.id,
        email: 'ana@example.com',
        passwordHash: 'hash-ana',
        emailVerified: false,
      });
    });

    it('encuentra el usuario sin distinguir mayúsculas', async () => {
      await users.create({ email: 'ana@example.com', passwordHash: 'hash-ana' });
      const found = await users.findCredentialsByEmail('ANA@EXAMPLE.COM');
      expect(found?.email).toBe('ana@example.com');
    });

    it('devuelve null si el correo no existe', async () => {
      await users.create({ email: 'ana@example.com', passwordHash: 'hash-ana' });
      await expect(users.findCredentialsByEmail('otra@example.com')).resolves.toBeNull();
    });

    it('trata el correo como dato, no como SQL', async () => {
      await users.create({ email: 'ana@example.com', passwordHash: 'hash-ana' });
      await expect(users.findCredentialsByEmail("' OR '1'='1")).resolves.toBeNull();
      await expect(users.findCredentialsByEmail("x'; DROP TABLE users; --")).resolves.toBeNull();
      expect(await countUsers()).toBe(1);
    });
  });

  describe('verificación de correo', () => {
    it('un usuario nuevo está SIN verificar (email_verified_at nulo)', async () => {
      const user = await users.create({ email: 'ana@example.com', passwordHash: 'hash' });
      const row = await pool.query<{ email_verified_at: Date | null }>(
        'SELECT email_verified_at FROM users WHERE id = $1',
        [user?.id],
      );
      expect(row.rows[0]?.email_verified_at).toBeNull();
      expect((await users.findCredentialsByEmail('ana@example.com'))?.emailVerified).toBe(false);
      expect(await users.findByEmail('ana@example.com')).toEqual({
        id: user?.id,
        email: 'ana@example.com',
        emailVerified: false,
      });
    });

    it('findByEmail no devuelve el hash de la contraseña y no distingue mayúsculas', async () => {
      await users.create({ email: 'ana@example.com', passwordHash: 'hash-secreto' });
      const found = await users.findByEmail('ANA@Example.COM');
      expect(found?.email).toBe('ana@example.com');
      expect(JSON.stringify(found)).not.toContain('hash-secreto');
      expect(Object.keys(found ?? {}).sort()).toEqual(['email', 'emailVerified', 'id']);
    });

    it('findByEmail devuelve null si el correo no existe', async () => {
      await expect(users.findByEmail('nadie@example.com')).resolves.toBeNull();
    });

    it('markEmailVerified marca la cuenta, actualiza updated_at y es idempotente (conserva la primera fecha)', async () => {
      const user = await users.create({ email: 'ana@example.com', passwordHash: 'hash' });

      await expect(users.markEmailVerified(user?.id ?? '')).resolves.toBe(true);
      const first = await pool.query<{ email_verified_at: Date; moved: boolean }>(
        'SELECT email_verified_at, updated_at > created_at AS moved FROM users WHERE id = $1',
        [user?.id],
      );
      expect(first.rows[0]?.email_verified_at).toBeInstanceOf(Date);
      expect(first.rows[0]?.moved).toBe(true);

      await expect(users.markEmailVerified(user?.id ?? '')).resolves.toBe(true);
      const second = await pool.query<{ email_verified_at: Date }>(
        'SELECT email_verified_at FROM users WHERE id = $1',
        [user?.id],
      );
      expect(second.rows[0]?.email_verified_at).toEqual(first.rows[0]?.email_verified_at);
      expect((await users.findCredentialsByEmail('ana@example.com'))?.emailVerified).toBe(true);
      expect((await users.findByEmail('ana@example.com'))?.emailVerified).toBe(true);
    });

    it('markEmailVerified solo afecta al usuario indicado y devuelve false si no existe', async () => {
      const ana = await users.create({ email: 'ana@example.com', passwordHash: 'hash' });
      await users.create({ email: 'luis@example.com', passwordHash: 'hash' });

      await users.markEmailVerified(ana?.id ?? '');
      await expect(users.markEmailVerified('00000000-0000-0000-0000-000000000000')).resolves.toBe(
        false,
      );

      expect((await users.findByEmail('ana@example.com'))?.emailVerified).toBe(true);
      expect((await users.findByEmail('luis@example.com'))?.emailVerified).toBe(false);
    });
  });

  describe('updatePasswordHash', () => {
    it('cambia el hash y actualiza updated_at cuando el hash esperado coincide', async () => {
      const user = await users.create({ email: 'ana@example.com', passwordHash: 'hash-viejo' });
      const updated = await users.updatePasswordHash({
        userId: user?.id ?? '',
        expectedHash: 'hash-viejo',
        newHash: 'hash-nuevo',
      });

      expect(updated).toBe(true);
      const row = await pool.query<{ password_hash: string; moved: boolean }>(
        'SELECT password_hash, updated_at > created_at AS moved FROM users',
      );
      expect(row.rows).toEqual([{ password_hash: 'hash-nuevo', moved: true }]);
    });

    it('no cambia nada si el hash actual ya no es el esperado (no pisa uno más reciente)', async () => {
      const user = await users.create({ email: 'ana@example.com', passwordHash: 'hash-reciente' });
      const updated = await users.updatePasswordHash({
        userId: user?.id ?? '',
        expectedHash: 'hash-viejo',
        newHash: 'hash-nuevo',
      });

      expect(updated).toBe(false);
      const row = await pool.query<{ password_hash: string }>('SELECT password_hash FROM users');
      expect(row.rows).toEqual([{ password_hash: 'hash-reciente' }]);
    });

    it('solo afecta al usuario indicado y devuelve false si no existe', async () => {
      await users.create({ email: 'ana@example.com', passwordHash: 'hash-igual' });
      const luis = await users.create({ email: 'luis@example.com', passwordHash: 'hash-igual' });

      await users.updatePasswordHash({
        userId: luis?.id ?? '',
        expectedHash: 'hash-igual',
        newHash: 'hash-de-luis',
      });
      const missing = await users.updatePasswordHash({
        userId: '00000000-0000-0000-0000-000000000000',
        expectedHash: 'hash-igual',
        newHash: 'otro',
      });

      expect(missing).toBe(false);
      const rows = await pool.query<{ email: string; password_hash: string }>(
        'SELECT email, password_hash FROM users ORDER BY email',
      );
      expect(rows.rows).toEqual([
        { email: 'ana@example.com', password_hash: 'hash-igual' },
        { email: 'luis@example.com', password_hash: 'hash-de-luis' },
      ]);
    });
  });
});
