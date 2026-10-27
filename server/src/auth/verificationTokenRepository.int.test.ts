import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTransaction } from '../db/transaction.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { createUserRepository } from './userRepository.js';
import { VERIFICATION_TOKEN_TTL_SECONDS } from './verificationPolicy.js';
import { createVerificationTokenRepository } from './verificationTokenRepository.js';
import { generateVerificationToken, hashVerificationToken } from './verificationTokens.js';

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';
const MINUTE = 60;
const HOUR = 60 * MINUTE;

describe('verificationTokenRepository (PostgreSQL de pruebas)', () => {
  let pool: pg.Pool;
  let users: ReturnType<typeof createUserRepository>;
  let tokens: ReturnType<typeof createVerificationTokenRepository>;

  const newHash = (): Buffer => hashVerificationToken(generateVerificationToken());

  const createUser = async (email = 'ana@example.com'): Promise<string> => {
    const user = await users.create({ email, passwordHash: 'hash' });
    if (!user) throw new Error('no se pudo crear el usuario de prueba');
    return user.id;
  };

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;

  const countTokens = async (where = 'TRUE'): Promise<number> =>
    (
      await rows<{ n: number }>(
        `SELECT count(*)::int AS n FROM email_verification_tokens WHERE ${where}`,
      )
    )[0]?.n ?? 0;

  // Envejece un token (en segundos) manteniendo created_at < expires_at.
  const age = async (
    tokenHash: Buffer,
    times: { createdAgo: number; expiresIn: number },
  ): Promise<void> => {
    await pool.query(
      `UPDATE email_verification_tokens
       SET created_at = now() - make_interval(secs => $2), expires_at = now() + make_interval(secs => $3)
       WHERE token_hash = $1`,
      [tokenHash, times.createdAgo, times.expiresIn],
    );
  };

  const replace = (userId: string, tokenHash = newHash()) =>
    withTransaction(pool, (client) =>
      createVerificationTokenRepository(client).replaceUnconsumed({ tokenHash, userId }),
    );

  beforeAll(async () => {
    pool = await openTestPool();
    users = createUserRepository(pool);
    tokens = createVerificationTokenRepository(pool);
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('estructura y restricciones', () => {
    it('create guarda solo el hash (32 bytes), sin consumir, con 24 horas de validez calculadas por PostgreSQL', async () => {
      const userId = await createUser();
      const tokenHash = newHash();

      const created = await tokens.create({ tokenHash, userId });

      expect(created.expiresAt).toBeInstanceOf(Date);
      const row = await rows<{
        token_hash: Buffer;
        user_id: string;
        consumed_at: Date | null;
        ttl: number;
      }>(
        `SELECT token_hash, user_id, consumed_at,
                extract(epoch FROM (expires_at - created_at))::float8 AS ttl
         FROM email_verification_tokens`,
      );
      expect(row).toHaveLength(1);
      expect(row[0]?.token_hash.equals(tokenHash)).toBe(true);
      expect(row[0]?.token_hash).toHaveLength(32);
      expect(row[0]?.user_id).toBe(userId);
      expect(row[0]?.consumed_at).toBeNull();
      expect(row[0]?.ttl).toBe(VERIFICATION_TOKEN_TTL_SECONDS);
      expect(VERIFICATION_TOKEN_TTL_SECONDS).toBe(24 * 60 * 60);
    });

    it('rechaza un hash que no mide 32 bytes', async () => {
      const userId = await createUser();
      for (const size of [0, 31, 33]) {
        await expect(
          tokens.create({ tokenHash: Buffer.alloc(size, 1), userId }),
        ).rejects.toMatchObject({ code: CHECK_VIOLATION });
      }
    });

    it('rechaza un usuario inexistente y un hash repetido', async () => {
      await expect(
        tokens.create({ tokenHash: newHash(), userId: '00000000-0000-0000-0000-000000000000' }),
      ).rejects.toMatchObject({ code: FOREIGN_KEY_VIOLATION });

      const userId = await createUser();
      const tokenHash = newHash();
      await tokens.create({ tokenHash, userId });
      const other = await createUser('luis@example.com');
      await expect(tokens.create({ tokenHash, userId: other })).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
    });

    it('rechaza una caducidad igual o anterior a la creación y un consumo anterior a la creación', async () => {
      const userId = await createUser();
      const insert = (extra: string) =>
        pool.query(
          `INSERT INTO email_verification_tokens (token_hash, user_id, created_at, expires_at, consumed_at)
           VALUES ($1, $2, ${extra})`,
          [newHash(), userId],
        );

      await expect(
        insert(`'2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z', NULL`),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
      await expect(
        insert(`'2030-01-01T00:00:00Z', '2029-12-31T00:00:00Z', NULL`),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
      await expect(
        insert(`'2030-01-01T00:00:00Z', '2030-01-02T00:00:00Z', '2029-12-31T00:00:00Z'`),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
      expect(await countTokens()).toBe(0);
    });

    it('como máximo UN token sin consumir por usuario, aunque se intente insertar otro directamente', async () => {
      const userId = await createUser();
      await tokens.create({ tokenHash: newHash(), userId });

      await expect(tokens.create({ tokenHash: newHash(), userId })).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
      expect(await countTokens()).toBe(1);
    });

    it('un usuario puede tener varios tokens ya consumidos y uno nuevo sin consumir', async () => {
      const userId = await createUser();
      for (let i = 0; i < 3; i += 1) {
        const tokenHash = newHash();
        await tokens.create({ tokenHash, userId });
        await tokens.consume(tokenHash);
      }
      await tokens.create({ tokenHash: newHash(), userId });

      expect(await countTokens('consumed_at IS NOT NULL')).toBe(3);
      expect(await countTokens('consumed_at IS NULL')).toBe(1);
    });

    it('al eliminar al usuario se eliminan sus tokens (ON DELETE CASCADE)', async () => {
      const ana = await createUser('ana@example.com');
      const luis = await createUser('luis@example.com');
      await tokens.create({ tokenHash: newHash(), userId: ana });
      await tokens.create({ tokenHash: newHash(), userId: luis });

      await pool.query('DELETE FROM users WHERE id = $1', [ana]);

      expect(await countTokens()).toBe(1);
      expect(
        (await rows<{ user_id: string }>('SELECT user_id FROM email_verification_tokens'))[0]
          ?.user_id,
      ).toBe(luis);
    });
  });

  describe('consume', () => {
    it('un token válido se consume una vez y devuelve el usuario', async () => {
      const userId = await createUser();
      const tokenHash = newHash();
      await tokens.create({ tokenHash, userId });

      await expect(tokens.consume(tokenHash)).resolves.toEqual({ userId });

      const row = await rows<{ consumed_at: Date | null }>(
        'SELECT consumed_at FROM email_verification_tokens WHERE token_hash = $1',
        [tokenHash],
      );
      expect(row[0]?.consumed_at).toBeInstanceOf(Date);
    });

    it('un token ya consumido no se puede reutilizar y su fecha de consumo no cambia', async () => {
      const userId = await createUser();
      const tokenHash = newHash();
      await tokens.create({ tokenHash, userId });
      await tokens.consume(tokenHash);
      const first = await rows<{ consumed_at: Date }>(
        'SELECT consumed_at FROM email_verification_tokens',
      );

      await expect(tokens.consume(tokenHash)).resolves.toBeNull();

      const second = await rows<{ consumed_at: Date }>(
        'SELECT consumed_at FROM email_verification_tokens',
      );
      expect(second[0]?.consumed_at).toEqual(first[0]?.consumed_at);
    });

    it('un token desconocido devuelve null', async () => {
      await createUser();
      await expect(tokens.consume(newHash())).resolves.toBeNull();
    });

    it('un token caducado devuelve null y no se consume; unos segundos antes de caducar, sí', async () => {
      const userId = await createUser();
      const expired = newHash();
      const aboutToExpire = await createUser('luis@example.com');
      const almost = newHash();
      await tokens.create({ tokenHash: expired, userId });
      await tokens.create({ tokenHash: almost, userId: aboutToExpire });
      await age(expired, { createdAgo: VERIFICATION_TOKEN_TTL_SECONDS + HOUR, expiresIn: -1 });
      await age(almost, { createdAgo: VERIFICATION_TOKEN_TTL_SECONDS - 60, expiresIn: 60 });

      await expect(tokens.consume(expired)).resolves.toBeNull();
      expect(
        await countTokens(`token_hash = '\\x${expired.toString('hex')}' AND consumed_at IS NULL`),
      ).toBe(1);
      await expect(tokens.consume(almost)).resolves.toEqual({ userId: aboutToExpire });
    });

    it('CONSUMO CONCURRENTE: de varios consumos simultáneos del mismo token solo uno tiene éxito', async () => {
      for (let round = 0; round < 5; round += 1) {
        const userId = await createUser(`ronda-${round}@example.com`);
        const tokenHash = newHash();
        await tokens.create({ tokenHash, userId });

        const results = await Promise.all(
          Array.from({ length: 10 }, () => tokens.consume(tokenHash)),
        );

        expect(results.filter((result) => result !== null)).toHaveLength(1);
        expect(results.find((result) => result !== null)).toEqual({ userId });
      }
    });

    it('consumir un token no afecta a los de otros usuarios', async () => {
      const ana = await createUser('ana@example.com');
      const luis = await createUser('luis@example.com');
      const anaHash = newHash();
      const luisHash = newHash();
      await tokens.create({ tokenHash: anaHash, userId: ana });
      await tokens.create({ tokenHash: luisHash, userId: luis });

      await tokens.consume(anaHash);

      await expect(tokens.consume(luisHash)).resolves.toEqual({ userId: luis });
    });
  });

  describe('replaceUnconsumed', () => {
    it('usuario sin tokens: emite el primero', async () => {
      const userId = await createUser();
      const result = await replace(userId);
      expect(result.issued).toBe(true);
      expect(await countTokens('consumed_at IS NULL')).toBe(1);
    });

    it('dentro del enfriamiento (hace menos de un minuto) no emite nada y conserva el token anterior', async () => {
      const userId = await createUser();
      const first = newHash();
      await tokens.create({ tokenHash: first, userId });

      const result = await replace(userId);

      expect(result).toEqual({ issued: false, reason: 'cooldown' });
      expect(await countTokens()).toBe(1);
      await expect(tokens.consume(first)).resolves.toEqual({ userId });
    });

    it('pasado el enfriamiento INVALIDA el anterior (queda inservible) y emite uno nuevo', async () => {
      const userId = await createUser();
      const first = newHash();
      await tokens.create({ tokenHash: first, userId });
      await age(first, { createdAgo: 2 * MINUTE, expiresIn: HOUR });
      const second = newHash();

      const result = await replace(userId, second);

      expect(result.issued).toBe(true);
      expect(await countTokens()).toBe(1);
      await expect(tokens.consume(first)).resolves.toBeNull();
      await expect(tokens.consume(second)).resolves.toEqual({ userId });
    });

    it('invalida también un token anterior ya caducado, sin tocar los consumidos', async () => {
      const userId = await createUser();
      const consumed = newHash();
      await tokens.create({ tokenHash: consumed, userId });
      await tokens.consume(consumed);
      const expired = newHash();
      await tokens.create({ tokenHash: expired, userId });
      await age(expired, { createdAgo: VERIFICATION_TOKEN_TTL_SECONDS + HOUR, expiresIn: -60 });
      await age(consumed, {
        createdAgo: VERIFICATION_TOKEN_TTL_SECONDS + 2 * HOUR,
        expiresIn: -120,
      });

      const result = await replace(userId);

      expect(result.issued).toBe(true);
      expect(await countTokens('consumed_at IS NOT NULL')).toBe(1);
      expect(await countTokens('consumed_at IS NULL')).toBe(1);
      await expect(tokens.consume(expired)).resolves.toBeNull();
    });

    it('un usuario inexistente no emite nada', async () => {
      const result = await replace('00000000-0000-0000-0000-000000000000');
      expect(result).toEqual({ issued: false, reason: 'user_missing' });
      expect(await countTokens()).toBe(0);
    });

    it('SOLICITUDES CONCURRENTES: solo una emite el token; el resto queda en enfriamiento y hay un único token activo', async () => {
      for (let round = 0; round < 4; round += 1) {
        const userId = await createUser(`ronda-${round}@example.com`);
        const old = newHash();
        await tokens.create({ tokenHash: old, userId });
        await age(old, { createdAgo: 5 * MINUTE, expiresIn: HOUR });

        const results = await Promise.all(Array.from({ length: 6 }, () => replace(userId)));

        expect(results.filter((result) => result.issued)).toHaveLength(1);
        expect(results.filter((result) => !result.issued)).toEqual(
          Array.from({ length: 5 }, () => ({ issued: false, reason: 'cooldown' })),
        );
        expect(await countTokens(`user_id = '${userId}' AND consumed_at IS NULL`)).toBe(1);
        await expect(tokens.consume(old)).resolves.toBeNull();
      }
    });

    it('una transacción que falla deja intactos los tokens anteriores (no se pierde el enlace válido)', async () => {
      const userId = await createUser();
      const first = newHash();
      await tokens.create({ tokenHash: first, userId });
      await age(first, { createdAgo: 5 * MINUTE, expiresIn: HOUR });

      await expect(
        withTransaction(pool, async (client) => {
          const result = await createVerificationTokenRepository(client).replaceUnconsumed({
            tokenHash: newHash(),
            userId,
          });
          expect(result.issued).toBe(true);
          throw new Error('fallo posterior en la transacción');
        }),
      ).rejects.toThrow('fallo posterior');

      expect(await countTokens()).toBe(1);
      await expect(tokens.consume(first)).resolves.toEqual({ userId });
    });

    it('los tokens de un usuario no afectan a los de otro', async () => {
      const ana = await createUser('ana@example.com');
      const luis = await createUser('luis@example.com');
      const luisToken = newHash();
      await tokens.create({ tokenHash: luisToken, userId: luis });

      await replace(ana);

      expect(await countTokens(`user_id = '${luis}'`)).toBe(1);
      await expect(tokens.consume(luisToken)).resolves.toEqual({ userId: luis });
    });
  });
});
