import { hash } from '@node-rs/argon2';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import type { AuthService, IssuedSession } from './authService.js';
import { ARGON2_PARAMS, verifyPassword } from './passwordHasher.js';
import { createPostgresAuthService } from './postgresAuthService.js';
import { SESSION_ABSOLUTE_LIFETIME_SECONDS } from './sessionPolicy.js';
import { generateCsrfToken, generateSessionId, hashSessionId } from './sessionTokens.js';
import { createUserRepository } from './userRepository.js';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

// Argon2id real (64 MiB, 3 pasadas): cada hash tarda ~80 ms, así que se usan pocas operaciones.
describe('authService con PostgreSQL de pruebas y Argon2id real', () => {
  let pool: pg.Pool;
  let service: AuthService;

  const password = 'una-clave-larga-123';
  const ana = { email: 'ana@example.com', password };

  const expectOk = <T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> => {
    if (!result.ok) throw new Error(`se esperaba ok, se obtuvo ${JSON.stringify(result)}`);
    return result as Extract<T, { ok: true }>;
  };

  const registerAna = async (): Promise<{ userId: string; session: IssuedSession }> => {
    const result = expectOk(await service.register(ana));
    return { userId: result.user.id, session: result.session };
  };

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;

  const count = async (table: 'users' | 'sessions'): Promise<number> =>
    (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]?.n ?? 0;

  const setSessionTimes = async (
    sessionId: string,
    times: { createdAgo?: number; lastActivityAgo?: number; expiresIn?: number },
  ): Promise<void> => {
    const createdAgo = times.createdAgo ?? 0;
    const expiresIn = times.expiresIn ?? SESSION_ABSOLUTE_LIFETIME_SECONDS - createdAgo;
    await pool.query(
      `UPDATE sessions
       SET created_at = now() - make_interval(secs => $2),
           last_activity_at = now() - make_interval(secs => $3),
           expires_at = now() + make_interval(secs => $4)
       WHERE id_hash = $1`,
      [hashSessionId(sessionId), createdAgo, times.lastActivityAgo ?? 0, expiresIn],
    );
  };

  const sessionRow = async (sessionId: string) =>
    (
      await rows<{ created_at: Date; last_activity_at: Date; expires_at: Date }>(
        'SELECT created_at, last_activity_at, expires_at FROM sessions WHERE id_hash = $1',
        [hashSessionId(sessionId)],
      )
    )[0];

  beforeAll(async () => {
    pool = await openTestPool();
    service = await createPostgresAuthService(pool);
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('register', () => {
    it('crea el usuario con un hash Argon2id y una sesión que se puede resolver', async () => {
      const { userId, session } = await registerAna();

      const stored = await rows<{ email: string; password_hash: string }>(
        'SELECT email, password_hash FROM users',
      );
      expect(stored).toHaveLength(1);
      expect(stored[0]?.email).toBe('ana@example.com');
      expect(stored[0]?.password_hash.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
      expect(stored[0]?.password_hash).not.toContain(password);
      expect(await verifyPassword(stored[0]?.password_hash ?? '', password)).toBe(true);

      const resolved = await service.resolveSession(session.sessionId);
      expect(resolved?.user).toEqual({ id: userId, email: 'ana@example.com' });
      expect(resolved?.csrfToken).toBe(session.csrfToken);
    });

    it('en la base de datos solo existe el hash del identificador de sesión, nunca el identificador', async () => {
      const { session } = await registerAna();

      const sessionRows = await rows<{ id_hash: Buffer }>('SELECT id_hash FROM sessions');
      expect(sessionRows).toHaveLength(1);
      expect(sessionRows[0]?.id_hash.equals(hashSessionId(session.sessionId))).toBe(true);

      const dump = JSON.stringify(
        await rows(
          'SELECT s.*, u.email, u.password_hash FROM sessions s JOIN users u ON u.id = s.user_id',
        ),
      );
      expect(dump).not.toContain(session.sessionId);
      expect(dump).not.toContain(password);
    });

    it('la caducidad de la sesión emitida es de 30 días desde ahora', async () => {
      const { session } = await registerAna();
      const diff = await rows<{ days: number }>(
        `SELECT (extract(epoch FROM (expires_at - created_at)) / 86400)::float8 AS days FROM sessions`,
      );
      expect(diff[0]?.days).toBe(30);
      expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * DAY * 1000);
    });

    it('devuelve EMAIL_TAKEN para un correo repetido (también con otras mayúsculas) y no crea nada más', async () => {
      await registerAna();

      const same = await service.register(ana);
      const otherCase = await service.register({ email: 'ANA@Example.com', password });

      expect(same).toEqual({ ok: false, error: 'EMAIL_TAKEN' });
      expect(otherCase).toEqual({ ok: false, error: 'EMAIL_TAKEN' });
      expect(await count('users')).toBe(1);
      expect(await count('sessions')).toBe(1);
    });

    it('con registros simultáneos del mismo correo, exactamente uno lo consigue', async () => {
      const results = await Promise.all(Array.from({ length: 3 }, () => service.register(ana)));

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([
        { ok: false, error: 'EMAIL_TAKEN' },
        { ok: false, error: 'EMAIL_TAKEN' },
      ]);
      expect(await count('users')).toBe(1);
      expect(await count('sessions')).toBe(1);
    });

    it('rechaza una contraseña común sin crear nada', async () => {
      const result = await service.register({ email: 'ana@example.com', password: 'Password1234' });

      expect(result).toEqual({ ok: false, error: 'PASSWORD_TOO_COMMON' });
      expect(await count('users')).toBe(0);
      expect(await count('sessions')).toBe(0);
    });

    it('es atómico: si falla la creación de la sesión no queda ningún usuario nuevo', async () => {
      // Dos servicios que emiten siempre el mismo identificador: el segundo choca con la clave
      // primaria de sessions justo después de haber insertado el usuario dentro de la transacción.
      const fixedId = generateSessionId();
      const fixed = await createPostgresAuthService(pool, {
        createSessionId: () => ({ id: fixedId, idHash: hashSessionId(fixedId) }),
        generateCsrfToken,
      });
      expectOk(await fixed.register(ana));

      await expect(fixed.register({ email: 'luis@example.com', password })).rejects.toMatchObject({
        code: '23505',
      });

      const emails = await rows<{ email: string }>('SELECT email FROM users ORDER BY email');
      expect(emails).toEqual([{ email: 'ana@example.com' }]);
      expect(await count('sessions')).toBe(1);
      // Y el correo del intento fallido sigue libre.
      expectOk(await service.register({ email: 'luis@example.com', password }));
    });
  });

  describe('login', () => {
    it('con credenciales correctas devuelve una sesión que se puede resolver', async () => {
      const { userId } = await registerAna();

      const result = expectOk(await service.login(ana));

      expect(result.user).toEqual({ id: userId, email: 'ana@example.com' });
      expect((await service.resolveSession(result.session.sessionId))?.user.id).toBe(userId);
    });

    it('acepta el correo con otras mayúsculas (citext)', async () => {
      await registerAna();
      expectOk(await service.login({ email: 'ANA@EXAMPLE.COM', password }));
    });

    it('devuelve el mismo resultado para contraseña incorrecta y cuenta inexistente, sin crear sesión', async () => {
      await registerAna();
      const sessionsBefore = await count('sessions');

      const wrongPassword = await service.login({
        email: 'ana@example.com',
        password: 'otra-clave-larga-1',
      });
      const unknownAccount = await service.login({ email: 'nadie@example.com', password });

      expect(wrongPassword).toEqual({ ok: false, error: 'INVALID_CREDENTIALS' });
      expect(unknownAccount).toEqual(wrongPassword);
      expect(await count('sessions')).toBe(sessionsBefore);
    });

    it('cada login crea una sesión nueva e independiente (anti-fijación)', async () => {
      const { session: registered } = await registerAna();

      const first = expectOk(await service.login(ana)).session;
      const second = expectOk(await service.login(ana)).session;

      expect(new Set([registered.sessionId, first.sessionId, second.sessionId]).size).toBe(3);
      expect(new Set([registered.csrfToken, first.csrfToken, second.csrfToken]).size).toBe(3);
      expect(await count('sessions')).toBe(3);

      // Cerrar una no afecta a las demás.
      await service.logout(first.sessionId);
      expect(await service.resolveSession(first.sessionId)).toBeNull();
      expect(await service.resolveSession(second.sessionId)).not.toBeNull();
      expect(await service.resolveSession(registered.sessionId)).not.toBeNull();
    });

    it('actualiza un hash con parámetros antiguos al hash actual tras un login correcto', async () => {
      const users = createUserRepository(pool);
      const legacyHash = await hash(password, {
        // Valores numéricos de la biblioteca: Argon2id = 2, v0x13 = 1.
        algorithm: 2,
        version: 1,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
        outputLen: 32,
      });
      await users.create({ email: 'ana@example.com', passwordHash: legacyHash });

      expectOk(await service.login(ana));

      const stored = await rows<{ password_hash: string }>('SELECT password_hash FROM users');
      const upgraded = stored[0]?.password_hash ?? '';
      expect(upgraded).not.toBe(legacyHash);
      expect(upgraded.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
      expect(await verifyPassword(upgraded, password)).toBe(true);
      expect(ARGON2_PARAMS.memoryCost).toBe(65536);
    });

    it('no toca un hash antiguo si la contraseña es incorrecta', async () => {
      const users = createUserRepository(pool);
      const legacyHash = await hash(password, {
        algorithm: 2,
        version: 1,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
        outputLen: 32,
      });
      await users.create({ email: 'ana@example.com', passwordHash: legacyHash });

      const result = await service.login({
        email: 'ana@example.com',
        password: 'otra-clave-larga-1',
      });

      expect(result).toEqual({ ok: false, error: 'INVALID_CREDENTIALS' });
      const stored = await rows<{ password_hash: string }>('SELECT password_hash FROM users');
      expect(stored[0]?.password_hash).toBe(legacyHash);
    });
  });

  describe('logout', () => {
    it('invalida la sesión y borra su fila; repetirlo no falla', async () => {
      const { session } = await registerAna();

      await service.logout(session.sessionId);

      expect(await service.resolveSession(session.sessionId)).toBeNull();
      expect(await count('sessions')).toBe(0);
      await expect(service.logout(session.sessionId)).resolves.toBeUndefined();
    });

    it('ignora identificadores inválidos o desconocidos sin tocar otras sesiones', async () => {
      const { session } = await registerAna();

      await service.logout('no-es-un-identificador');
      await service.logout(generateSessionId());
      await service.logout(undefined);

      expect(await service.resolveSession(session.sessionId)).not.toBeNull();
    });
  });

  describe('resolveSession: caducidad', () => {
    it('es null para identificadores inválidos o desconocidos', async () => {
      await registerAna();
      expect(await service.resolveSession('basura')).toBeNull();
      expect(await service.resolveSession(generateSessionId())).toBeNull();
      expect(await service.resolveSession(undefined)).toBeNull();
    });

    it('es null con la caducidad absoluta superada, aunque haya actividad reciente', async () => {
      const { session } = await registerAna();
      await setSessionTimes(session.sessionId, {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS + DAY,
        lastActivityAgo: 1,
        expiresIn: -60,
      });

      expect(await service.resolveSession(session.sessionId)).toBeNull();
    });

    it('es null con 7 días de inactividad y sigue válida unos segundos antes', async () => {
      const { session } = await registerAna();

      await setSessionTimes(session.sessionId, { createdAgo: 8 * DAY, lastActivityAgo: 7 * DAY });
      expect(await service.resolveSession(session.sessionId)).toBeNull();

      await setSessionTimes(session.sessionId, {
        createdAgo: 8 * DAY,
        lastActivityAgo: 7 * DAY - 60,
      });
      expect(await service.resolveSession(session.sessionId)).not.toBeNull();
    });

    it('no escribe en la base de datos si la actividad es reciente (menos de 5 minutos)', async () => {
      const { session } = await registerAna();
      await setSessionTimes(session.sessionId, { lastActivityAgo: 2 * MINUTE });
      const before = await sessionRow(session.sessionId);

      await service.resolveSession(session.sessionId);

      expect(await sessionRow(session.sessionId)).toEqual(before);
    });

    it('con más de 5 minutos actualiza last_activity_at sin ampliar la caducidad absoluta', async () => {
      const { session } = await registerAna();
      await setSessionTimes(session.sessionId, {
        createdAgo: 3 * DAY,
        lastActivityAgo: 6 * MINUTE,
      });
      const before = await sessionRow(session.sessionId);

      expect(await service.resolveSession(session.sessionId)).not.toBeNull();

      const after = await sessionRow(session.sessionId);
      expect(after?.last_activity_at.getTime()).toBeGreaterThan(before!.last_activity_at.getTime());
      expect(after?.expires_at).toEqual(before?.expires_at);
      expect(after?.created_at).toEqual(before?.created_at);
    });

    it('una sesión caducada no se reactiva al consultarla repetidamente', async () => {
      const { session } = await registerAna();
      await setSessionTimes(session.sessionId, { createdAgo: 9 * DAY, lastActivityAgo: 8 * DAY });
      const before = await sessionRow(session.sessionId);

      for (let i = 0; i < 3; i += 1) {
        expect(await service.resolveSession(session.sessionId)).toBeNull();
      }

      expect(await sessionRow(session.sessionId)).toEqual(before);
    });

    it('la sesión deja de ser válida si se elimina al usuario', async () => {
      const { userId, session } = await registerAna();
      await pool.query('DELETE FROM users WHERE id = $1', [userId]);

      expect(await service.resolveSession(session.sessionId)).toBeNull();
    });
  });

  describe('aislamiento entre usuarios', () => {
    it('cada sesión resuelve a su propio usuario y no al de otro', async () => {
      const luisResult = expectOk(
        await service.register({ email: 'luis@example.com', password: 'otra-clave-larga-9' }),
      );
      const { session: anaSession } = await registerAna();

      expect((await service.resolveSession(anaSession.sessionId))?.user.email).toBe(
        'ana@example.com',
      );
      expect((await service.resolveSession(luisResult.session.sessionId))?.user.email).toBe(
        'luis@example.com',
      );
      // El token CSRF de cada usuario es el suyo.
      expect(anaSession.csrfToken).not.toBe(luisResult.session.csrfToken);
    });

    it('cerrar la sesión de un usuario no cierra la de otro', async () => {
      const luis = expectOk(
        await service.register({ email: 'luis@example.com', password: 'otra-clave-larga-9' }),
      );
      const { session: anaSession } = await registerAna();

      await service.logout(anaSession.sessionId);

      expect(await service.resolveSession(luis.session.sessionId)).not.toBeNull();
    });
  });

  describe('errores de infraestructura', () => {
    it('se propagan como excepciones, no como credenciales inválidas', async () => {
      const brokenPool = await openTestPool();
      const broken = await createPostgresAuthService(brokenPool);
      await brokenPool.end();

      await expect(broken.login(ana)).rejects.toThrow();
      await expect(broken.register(ana)).rejects.toThrow();
      await expect(broken.resolveSession(generateSessionId())).rejects.toThrow();
      await expect(broken.logout(generateSessionId())).rejects.toThrow();
    });
  });
});
