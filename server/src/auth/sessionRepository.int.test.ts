import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import { createSessionRepository } from './sessionRepository.js';
import {
  SESSION_ABSOLUTE_LIFETIME_SECONDS,
  SESSION_IDLE_TIMEOUT_SECONDS,
} from './sessionPolicy.js';
import { createUserRepository } from './userRepository.js';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

describe('sessionRepository (PostgreSQL de pruebas)', () => {
  let pool: pg.Pool;
  let users: ReturnType<typeof createUserRepository>;
  let sessions: ReturnType<typeof createSessionRepository>;
  let nextHash = 1;

  const newHash = (): Buffer => Buffer.alloc(32, nextHash++);

  // Las sesiones solo se resuelven para cuentas con el correo verificado: los usuarios de estas
  // pruebas se verifican salvo que se pida lo contrario.
  const createUser = async (email = 'ana@example.com', verified = true): Promise<string> => {
    const user = await users.create({ email, passwordHash: 'hash' });
    if (!user) throw new Error('no se pudo crear el usuario de prueba');
    if (verified) await users.markEmailVerified(user.id);
    return user.id;
  };

  const createSession = async (userId: string, idHash = newHash()): Promise<Buffer> => {
    await sessions.create({ idHash, userId, csrfToken: 'csrf-de-prueba' });
    return idHash;
  };

  // Fija los tiempos de una sesión en relación con el reloj de PostgreSQL (segundos). Por defecto la
  // caducidad absoluta es created_at + 30 días, como al crearla.
  const setTimes = async (
    idHash: Buffer,
    times: { createdAgo?: number; lastActivityAgo?: number; expiresIn?: number },
  ): Promise<void> => {
    const createdAgo = times.createdAgo ?? 0;
    const lastActivityAgo = times.lastActivityAgo ?? 0;
    const expiresIn = times.expiresIn ?? SESSION_ABSOLUTE_LIFETIME_SECONDS - createdAgo;
    await pool.query(
      `UPDATE sessions
       SET created_at = now() - make_interval(secs => $2),
           last_activity_at = now() - make_interval(secs => $3),
           expires_at = now() + make_interval(secs => $4)
       WHERE id_hash = $1`,
      [idHash, createdAgo, lastActivityAgo, expiresIn],
    );
  };

  const snapshot = async (idHash: Buffer) => {
    const result = await pool.query<{
      created_at: Date;
      last_activity_at: Date;
      expires_at: Date;
    }>('SELECT created_at, last_activity_at, expires_at FROM sessions WHERE id_hash = $1', [
      idHash,
    ]);
    return result.rows[0];
  };

  const countSessions = async (): Promise<number> => {
    const result = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM sessions');
    return result.rows[0]?.n ?? 0;
  };

  beforeAll(async () => {
    pool = await openTestPool();
    users = createUserRepository(pool);
    sessions = createSessionRepository(pool);
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
    nextHash = 1;
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('create', () => {
    it('calcula expires_at en PostgreSQL: exactamente 30 días después de created_at', async () => {
      const userId = await createUser();
      const created = await sessions.create({
        idHash: newHash(),
        userId,
        csrfToken: 'csrf-de-prueba',
      });
      expect(created.createdAt).toBeInstanceOf(Date);
      expect(created.expiresAt.getTime() - created.createdAt.getTime()).toBe(
        SESSION_ABSOLUTE_LIFETIME_SECONDS * 1000,
      );
    });

    it('created_at y last_activity_at coinciden y están cerca del reloj de PostgreSQL', async () => {
      const userId = await createUser();
      const idHash = await createSession(userId);
      const result = await pool.query<{ same: boolean; recent: boolean }>(
        `SELECT created_at = last_activity_at AS same,
                created_at BETWEEN now() - interval '1 minute' AND now() + interval '1 minute' AS recent
         FROM sessions WHERE id_hash = $1`,
        [idHash],
      );
      expect(result.rows).toEqual([{ same: true, recent: true }]);
    });

    it('guarda el hash, el usuario y el token CSRF', async () => {
      const userId = await createUser();
      const idHash = newHash();
      await sessions.create({ idHash, userId, csrfToken: 'mi-token-csrf' });
      const row = await pool.query<{ user_id: string; csrf_token: string }>(
        'SELECT user_id, csrf_token FROM sessions WHERE id_hash = $1',
        [idHash],
      );
      expect(row.rows).toEqual([{ user_id: userId, csrf_token: 'mi-token-csrf' }]);
    });

    it('rechaza un usuario inexistente y un hash repetido (errores de infraestructura)', async () => {
      const userId = await createUser();
      await expect(
        sessions.create({
          idHash: newHash(),
          userId: '00000000-0000-0000-0000-000000000000',
          csrfToken: 'csrf',
        }),
      ).rejects.toMatchObject({ code: '23503' });

      const idHash = await createSession(userId);
      await expect(sessions.create({ idHash, userId, csrfToken: 'csrf' })).rejects.toMatchObject({
        code: '23505',
      });
    });
  });

  describe('findValidByHash', () => {
    it('devuelve la sesión válida con los datos del usuario y sin hash de contraseña', async () => {
      const userId = await createUser('ana@example.com');
      const idHash = await createSession(userId);

      const found = await sessions.findValidByHash(idHash);

      expect(found).toMatchObject({
        userId,
        email: 'ana@example.com',
        csrfToken: 'csrf-de-prueba',
        needsTouch: false,
      });
      expect(found?.expiresAt).toBeInstanceOf(Date);
      expect(JSON.stringify(found)).not.toMatch(/hash/i);
    });

    it('NO resuelve la sesión de una cuenta con el correo sin verificar, y sí en cuanto se verifica', async () => {
      const userId = await createUser('pendiente@example.com', false);
      const idHash = await createSession(userId);

      await expect(sessions.findValidByHash(idHash)).resolves.toBeNull();

      await users.markEmailVerified(userId);
      await expect(sessions.findValidByHash(idHash)).resolves.not.toBeNull();
    });

    it('devuelve null para un hash desconocido', async () => {
      await createSession(await createUser());
      await expect(sessions.findValidByHash(Buffer.alloc(32, 250))).resolves.toBeNull();
    });

    it('devuelve null con la caducidad absoluta superada, aunque la actividad sea reciente', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS + DAY,
        lastActivityAgo: 1,
        expiresIn: -1,
      });
      await expect(sessions.findValidByHash(idHash)).resolves.toBeNull();
    });

    it('sigue siendo válida unos segundos antes de la caducidad absoluta', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS - 60,
        lastActivityAgo: MINUTE,
        expiresIn: 60,
      });
      await expect(sessions.findValidByHash(idHash)).resolves.not.toBeNull();
    });

    it('devuelve null con 7 días o más de inactividad, aunque quede mucha caducidad absoluta', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, {
        createdAgo: 8 * DAY,
        lastActivityAgo: SESSION_IDLE_TIMEOUT_SECONDS,
      });
      await expect(sessions.findValidByHash(idHash)).resolves.toBeNull();

      await setTimes(idHash, { createdAgo: 8 * DAY, lastActivityAgo: 8 * DAY });
      await expect(sessions.findValidByHash(idHash)).resolves.toBeNull();
    });

    it('sigue siendo válida unos segundos antes de los 7 días de inactividad', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, {
        createdAgo: 8 * DAY,
        lastActivityAgo: SESSION_IDLE_TIMEOUT_SECONDS - 60,
      });
      await expect(sessions.findValidByHash(idHash)).resolves.not.toBeNull();
    });

    it('needsTouch es false con menos de 5 minutos de inactividad y true con más', async () => {
      const idHash = await createSession(await createUser());

      await setTimes(idHash, { lastActivityAgo: 4 * MINUTE });
      expect((await sessions.findValidByHash(idHash))?.needsTouch).toBe(false);

      await setTimes(idHash, { lastActivityAgo: 6 * MINUTE });
      expect((await sessions.findValidByHash(idHash))?.needsTouch).toBe(true);
    });

    it('no devuelve sesiones de otro usuario ni mezcla datos entre usuarios', async () => {
      const ana = await createUser('ana@example.com');
      const luis = await createUser('luis@example.com');
      const anaHash = await createSession(ana);
      const luisHash = await createSession(luis);

      expect((await sessions.findValidByHash(anaHash))?.email).toBe('ana@example.com');
      expect((await sessions.findValidByHash(luisHash))?.email).toBe('luis@example.com');
    });
  });

  describe('touch', () => {
    it('no escribe si la última actividad tiene menos de 5 minutos', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, { lastActivityAgo: 4 * MINUTE });
      const before = await snapshot(idHash);

      await expect(sessions.touch(idHash)).resolves.toBe(false);

      expect(await snapshot(idHash)).toEqual(before);
    });

    it('actualiza last_activity_at pasados 5 minutos y no toca created_at ni expires_at', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, { createdAgo: 2 * DAY, lastActivityAgo: 6 * MINUTE });
      const before = await snapshot(idHash);

      await expect(sessions.touch(idHash)).resolves.toBe(true);

      const after = await snapshot(idHash);
      expect(after?.created_at).toEqual(before?.created_at);
      expect(after?.expires_at).toEqual(before?.expires_at);
      expect(after!.last_activity_at.getTime()).toBeGreaterThan(before!.last_activity_at.getTime());
      const recent = await pool.query<{ recent: boolean }>(
        `SELECT last_activity_at > now() - interval '1 minute' AS recent FROM sessions
         WHERE id_hash = $1`,
        [idHash],
      );
      expect(recent.rows[0]?.recent).toBe(true);
    });

    it('tras actualizar deja de ser necesario volver a hacerlo (una sola escritura)', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, { lastActivityAgo: 10 * MINUTE });

      await expect(sessions.touch(idHash)).resolves.toBe(true);
      await expect(sessions.touch(idHash)).resolves.toBe(false);
      expect((await sessions.findValidByHash(idHash))?.needsTouch).toBe(false);
    });

    it('con peticiones simultáneas sobre una sesión antigua, solo una escribe', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, { lastActivityAgo: 10 * MINUTE });

      const results = await Promise.all(Array.from({ length: 6 }, () => sessions.touch(idHash)));

      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('no reactiva una sesión con la caducidad absoluta superada', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS + DAY,
        lastActivityAgo: 6 * MINUTE,
        expiresIn: -60,
      });
      const before = await snapshot(idHash);

      await expect(sessions.touch(idHash)).resolves.toBe(false);

      expect(await snapshot(idHash)).toEqual(before);
    });

    it('no reactiva una sesión con 7 días o más de inactividad', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, { createdAgo: 9 * DAY, lastActivityAgo: 8 * DAY });
      const before = await snapshot(idHash);

      await expect(sessions.touch(idHash)).resolves.toBe(false);

      expect(await snapshot(idHash)).toEqual(before);
    });

    it('no reactiva una sesión que caducó entre la lectura y la actualización', async () => {
      const idHash = await createSession(await createUser());
      await setTimes(idHash, { lastActivityAgo: 6 * MINUTE });

      // La lectura la ve válida y pendiente de actualizar...
      expect((await sessions.findValidByHash(idHash))?.needsTouch).toBe(true);
      // ...pero antes de que se ejecute el UPDATE la sesión caduca.
      await setTimes(idHash, { createdAgo: 9 * DAY, lastActivityAgo: 8 * DAY });
      const before = await snapshot(idHash);

      await expect(sessions.touch(idHash)).resolves.toBe(false);

      expect(await snapshot(idHash)).toEqual(before);
      await expect(sessions.findValidByHash(idHash)).resolves.toBeNull();
    });

    it('devuelve false para un hash desconocido', async () => {
      await expect(sessions.touch(Buffer.alloc(32, 251))).resolves.toBe(false);
    });
  });

  describe('deleteByHash', () => {
    it('borra solo la sesión indicada y devuelve true; después devuelve false', async () => {
      const userId = await createUser();
      const first = await createSession(userId);
      const second = await createSession(userId);

      await expect(sessions.deleteByHash(first)).resolves.toBe(true);
      await expect(sessions.deleteByHash(first)).resolves.toBe(false);

      await expect(sessions.findValidByHash(first)).resolves.toBeNull();
      await expect(sessions.findValidByHash(second)).resolves.not.toBeNull();
      expect(await countSessions()).toBe(1);
    });

    it('las sesiones desaparecen al eliminar al usuario (ON DELETE CASCADE)', async () => {
      const userId = await createUser();
      const idHash = await createSession(userId);
      await pool.query('DELETE FROM users WHERE id = $1', [userId]);
      await expect(sessions.findValidByHash(idHash)).resolves.toBeNull();
      expect(await countSessions()).toBe(0);
    });
  });

  describe('purgeExpired', () => {
    it('borra solo las caducadas por cualquiera de las dos reglas y devuelve cuántas', async () => {
      const userId = await createUser();
      const valid = await createSession(userId);
      const nearIdleLimit = await createSession(userId);
      const absoluteExpired = await createSession(userId);
      const idleExpired = await createSession(userId);
      const bothExpired = await createSession(userId);

      await setTimes(valid, {});
      await setTimes(nearIdleLimit, {
        createdAgo: 8 * DAY,
        lastActivityAgo: SESSION_IDLE_TIMEOUT_SECONDS - 60,
      });
      await setTimes(absoluteExpired, {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS + DAY,
        lastActivityAgo: 1,
        expiresIn: -60,
      });
      await setTimes(idleExpired, { createdAgo: 9 * DAY, lastActivityAgo: 8 * DAY });
      await setTimes(bothExpired, {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS + DAY,
        lastActivityAgo: 20 * DAY,
        expiresIn: -60,
      });

      await expect(sessions.purgeExpired()).resolves.toBe(3);

      const remaining = await pool.query<{ id_hash: Buffer }>('SELECT id_hash FROM sessions');
      const remainingHashes = remaining.rows.map((row) => row.id_hash.toString('hex')).sort();
      expect(remainingHashes).toEqual([valid, nearIdleLimit].map((h) => h.toString('hex')).sort());
    });

    it('es idempotente: una segunda ejecución no borra nada', async () => {
      const userId = await createUser();
      const expired = await createSession(userId);
      await createSession(userId);
      await setTimes(expired, { createdAgo: 9 * DAY, lastActivityAgo: 8 * DAY });

      await expect(sessions.purgeExpired()).resolves.toBe(1);
      await expect(sessions.purgeExpired()).resolves.toBe(0);
      expect(await countSessions()).toBe(1);
    });

    it('con la tabla vacía devuelve 0', async () => {
      await expect(sessions.purgeExpired()).resolves.toBe(0);
    });
  });
});
