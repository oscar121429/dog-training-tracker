import { hash } from '@node-rs/argon2';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import type { AuthService } from './authService.js';
import { verifyPassword } from './passwordHasher.js';
import { createPostgresAuthService } from './postgresAuthService.js';
import { SESSION_ABSOLUTE_LIFETIME_SECONDS } from './sessionPolicy.js';
import { generateSessionId, hashSessionId } from './sessionTokens.js';
import { createUserRepository } from './userRepository.js';
import { generateVerificationToken, hashVerificationToken } from './verificationTokens.js';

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

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;

  const count = async (table: 'users' | 'sessions' | 'email_verification_tokens') =>
    (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]?.n ?? 0;

  // Simula la verificación del correo directamente en la base de datos. La verificación real
  // (token, consumo, reenvío) tiene sus propias pruebas.
  const markVerified = async (userId: string) => {
    await pool.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [userId]);
  };

  // Registra, verifica el correo e inicia sesión: devuelve una sesión utilizable.
  const signUpVerified = async (email: string, pass = password) => {
    const registered = expectOk(await service.register({ email, password: pass }));
    await markVerified(registered.user.id);
    const login = expectOk(await service.login({ email, password: pass }));
    return { user: login.user, session: login.session };
  };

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
    it('crea una cuenta SIN verificar, con un hash Argon2id, y NO crea ninguna sesión', async () => {
      const result = expectOk(await service.register(ana));

      const stored = await rows<{
        email: string;
        password_hash: string;
        email_verified_at: Date | null;
      }>('SELECT email, password_hash, email_verified_at FROM users');
      expect(stored).toHaveLength(1);
      expect(stored[0]?.email).toBe('ana@example.com');
      expect(stored[0]?.email_verified_at).toBeNull();
      expect(stored[0]?.password_hash.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
      expect(stored[0]?.password_hash).not.toContain(password);
      expect(await verifyPassword(stored[0]?.password_hash ?? '', password)).toBe(true);
      expect(result.user.email).toBe('ana@example.com');
      expect(await count('sessions')).toBe(0);
    });

    it('guarda el hash del token de verificación, nunca el token en claro, con 24 horas de validez', async () => {
      const result = expectOk(await service.register(ana));

      const tokenRows = await rows<{ token_hash: Buffer; user_id: string; ttl: number }>(
        `SELECT token_hash, user_id, extract(epoch FROM (expires_at - created_at))::float8 AS ttl
         FROM email_verification_tokens`,
      );
      expect(tokenRows).toHaveLength(1);
      expect(tokenRows[0]?.token_hash.equals(hashVerificationToken(result.verificationToken))).toBe(
        true,
      );
      expect(tokenRows[0]?.user_id).toBe(result.user.id);
      expect(tokenRows[0]?.ttl).toBe(24 * 60 * 60);
      const dump = JSON.stringify([
        ...(await rows('SELECT * FROM users')),
        ...(await rows('SELECT * FROM email_verification_tokens')),
      ]);
      expect(dump).not.toContain(result.verificationToken);
      expect(dump).not.toContain(password);
    });

    it('devuelve EMAIL_TAKEN para un correo repetido (también con otras mayúsculas) sin crear nada más', async () => {
      await service.register(ana);

      const same = await service.register(ana);
      const otherCase = await service.register({ email: 'ANA@Example.com', password });

      expect(same).toEqual({ ok: false, error: 'EMAIL_TAKEN' });
      expect(otherCase).toEqual({ ok: false, error: 'EMAIL_TAKEN' });
      expect(await count('users')).toBe(1);
      expect(await count('email_verification_tokens')).toBe(1);
    });

    it('con registros simultáneos del mismo correo, exactamente uno lo consigue', async () => {
      const results = await Promise.all(Array.from({ length: 3 }, () => service.register(ana)));

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([
        { ok: false, error: 'EMAIL_TAKEN' },
        { ok: false, error: 'EMAIL_TAKEN' },
      ]);
      expect(await count('users')).toBe(1);
      expect(await count('email_verification_tokens')).toBe(1);
    });

    it('rechaza una contraseña común sin crear nada', async () => {
      const result = await service.register({ email: 'ana@example.com', password: 'Password1234' });

      expect(result).toEqual({ ok: false, error: 'PASSWORD_TOO_COMMON' });
      expect(await count('users')).toBe(0);
      expect(await count('email_verification_tokens')).toBe(0);
    });

    it('es atómico: si falla la creación del token no queda ningún usuario nuevo', async () => {
      // Dos registros que generan el MISMO token: el segundo choca con la clave primaria de
      // email_verification_tokens justo después de haber insertado el usuario en la transacción.
      const fixedToken = generateVerificationToken();
      const fixed = await createPostgresAuthService(pool, {
        generateVerificationToken: () => fixedToken,
      });
      expectOk(await fixed.register(ana));

      await expect(fixed.register({ email: 'luis@example.com', password })).rejects.toMatchObject({
        code: '23505',
      });

      const emails = await rows<{ email: string }>('SELECT email FROM users ORDER BY email');
      expect(emails).toEqual([{ email: 'ana@example.com' }]);
      expect(await count('email_verification_tokens')).toBe(1);
      // Y el correo del intento fallido sigue libre.
      expectOk(await service.register({ email: 'luis@example.com', password }));
    });
  });

  describe('login: cuentas sin verificar y verificadas', () => {
    it('una cuenta sin verificar con la contraseña correcta: EMAIL_NOT_VERIFIED y ninguna sesión', async () => {
      expectOk(await service.register(ana));

      const result = await service.login(ana);

      expect(result).toEqual({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
      expect(await count('sessions')).toBe(0);
    });

    it('con la contraseña INCORRECTA, una cuenta sin verificar sigue dando INVALID_CREDENTIALS (no revela nada)', async () => {
      expectOk(await service.register(ana));

      const wrong = await service.login({
        email: 'ana@example.com',
        password: 'otra-clave-larga-1',
      });
      const unknown = await service.login({ email: 'nadie@example.com', password });

      expect(wrong).toEqual({ ok: false, error: 'INVALID_CREDENTIALS' });
      expect(unknown).toEqual(wrong);
    });

    it('en cuanto se verifica el correo, el login funciona y crea una sesión', async () => {
      const registered = expectOk(await service.register(ana));
      await markVerified(registered.user.id);

      const result = expectOk(await service.login(ana));

      expect(result.user).toEqual({ id: registered.user.id, email: 'ana@example.com' });
      expect(await count('sessions')).toBe(1);
      expect((await service.resolveSession(result.session.sessionId))?.user.id).toBe(
        registered.user.id,
      );
    });

    it('acepta el correo con otras mayúsculas (citext)', async () => {
      await signUpVerified('ana@example.com');
      expectOk(await service.login({ email: 'ANA@EXAMPLE.COM', password }));
    });

    it('cada login crea una sesión nueva e independiente (anti-fijación)', async () => {
      const first = await signUpVerified('ana@example.com');
      const second = expectOk(await service.login(ana)).session;
      const third = expectOk(await service.login(ana)).session;

      const ids = [first.session.sessionId, second.sessionId, third.sessionId];
      expect(new Set(ids).size).toBe(3);
      expect(new Set([first.session.csrfToken, second.csrfToken, third.csrfToken]).size).toBe(3);
      expect(await count('sessions')).toBe(3);
      await service.logout(second.sessionId);
      expect(await service.resolveSession(second.sessionId)).toBeNull();
      expect(await service.resolveSession(first.session.sessionId)).not.toBeNull();
      expect(await service.resolveSession(third.sessionId)).not.toBeNull();
    });

    it('un hash antiguo (19 MiB, 2 pasadas) sigue sirviendo y se actualiza al hash actual', async () => {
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
      const created = await users.create({ email: 'ana@example.com', passwordHash: legacyHash });
      await markVerified(created?.id ?? '');

      expectOk(await service.login(ana));

      const stored = await rows<{ password_hash: string }>('SELECT password_hash FROM users');
      const upgraded = stored[0]?.password_hash ?? '';
      expect(upgraded).not.toBe(legacyHash);
      expect(upgraded.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
      expect(await verifyPassword(upgraded, password)).toBe(true);
    });

    it('un hash antiguo NO se actualiza si la cuenta no está verificada ni si la contraseña es incorrecta', async () => {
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

      expect(await service.login(ana)).toEqual({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
      expect(
        await service.login({ email: 'ana@example.com', password: 'otra-clave-larga-1' }),
      ).toEqual({ ok: false, error: 'INVALID_CREDENTIALS' });

      const stored = await rows<{ password_hash: string }>('SELECT password_hash FROM users');
      expect(stored[0]?.password_hash).toBe(legacyHash);
    });
  });

  describe('logout y sesiones', () => {
    it('logout invalida la sesión y borra su fila; repetirlo no falla', async () => {
      const { session } = await signUpVerified('ana@example.com');

      await service.logout(session.sessionId);

      expect(await service.resolveSession(session.sessionId)).toBeNull();
      expect(await count('sessions')).toBe(0);
      await expect(service.logout(session.sessionId)).resolves.toBeUndefined();
    });

    it('ignora identificadores inválidos o desconocidos sin tocar otras sesiones', async () => {
      const { session } = await signUpVerified('ana@example.com');

      await service.logout('no-es-un-identificador');
      await service.logout(generateSessionId());
      await service.logout(undefined);

      expect(await service.resolveSession(session.sessionId)).not.toBeNull();
    });

    it('resolveSession es null para identificadores inválidos o desconocidos', async () => {
      await signUpVerified('ana@example.com');
      expect(await service.resolveSession('basura')).toBeNull();
      expect(await service.resolveSession(generateSessionId())).toBeNull();
      expect(await service.resolveSession(undefined)).toBeNull();
    });

    it('BARRERA: una sesión de una cuenta sin verificar NUNCA se resuelve (aunque exista en la base de datos)', async () => {
      const { user, session } = await signUpVerified('ana@example.com');
      expect(await service.resolveSession(session.sessionId)).not.toBeNull();

      // Caso imposible por el flujo normal (el login lo impide), pero la barrera lo cubre.
      await pool.query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [user.id]);
      expect(await service.resolveSession(session.sessionId)).toBeNull();

      await markVerified(user.id);
      expect(await service.resolveSession(session.sessionId)).not.toBeNull();
    });

    it('es null con la caducidad absoluta superada, aunque haya actividad reciente', async () => {
      const { session } = await signUpVerified('ana@example.com');
      await setSessionTimes(session.sessionId, {
        createdAgo: SESSION_ABSOLUTE_LIFETIME_SECONDS + DAY,
        lastActivityAgo: 1,
        expiresIn: -60,
      });

      expect(await service.resolveSession(session.sessionId)).toBeNull();
    });

    it('es null con 7 días de inactividad y sigue válida unos segundos antes', async () => {
      const { session } = await signUpVerified('ana@example.com');

      await setSessionTimes(session.sessionId, { createdAgo: 8 * DAY, lastActivityAgo: 7 * DAY });
      expect(await service.resolveSession(session.sessionId)).toBeNull();

      await setSessionTimes(session.sessionId, {
        createdAgo: 8 * DAY,
        lastActivityAgo: 7 * DAY - 60,
      });
      expect(await service.resolveSession(session.sessionId)).not.toBeNull();
    });

    it('no escribe en la base de datos si la actividad es reciente (menos de 5 minutos)', async () => {
      const { session } = await signUpVerified('ana@example.com');
      await setSessionTimes(session.sessionId, { lastActivityAgo: 2 * MINUTE });
      const before = await sessionRow(session.sessionId);

      await service.resolveSession(session.sessionId);

      expect(await sessionRow(session.sessionId)).toEqual(before);
    });

    it('con más de 5 minutos actualiza last_activity_at sin ampliar la caducidad absoluta', async () => {
      const { session } = await signUpVerified('ana@example.com');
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
      const { session } = await signUpVerified('ana@example.com');
      await setSessionTimes(session.sessionId, { createdAgo: 9 * DAY, lastActivityAgo: 8 * DAY });
      const before = await sessionRow(session.sessionId);

      for (let i = 0; i < 3; i += 1) {
        expect(await service.resolveSession(session.sessionId)).toBeNull();
      }

      expect(await sessionRow(session.sessionId)).toEqual(before);
    });

    it('la sesión deja de ser válida si se elimina al usuario', async () => {
      const { user, session } = await signUpVerified('ana@example.com');
      await pool.query('DELETE FROM users WHERE id = $1', [user.id]);

      expect(await service.resolveSession(session.sessionId)).toBeNull();
    });
  });

  describe('aislamiento entre usuarios', () => {
    it('cada sesión resuelve a su propio usuario y no al de otro', async () => {
      const luis = await signUpVerified('luis@example.com', 'otra-clave-larga-9');
      const anaSession = await signUpVerified('ana@example.com');

      expect((await service.resolveSession(anaSession.session.sessionId))?.user.email).toBe(
        'ana@example.com',
      );
      expect((await service.resolveSession(luis.session.sessionId))?.user.email).toBe(
        'luis@example.com',
      );
      expect(anaSession.session.csrfToken).not.toBe(luis.session.csrfToken);
    });

    it('cerrar la sesión de un usuario no cierra la de otro, y verificar a uno no verifica a otro', async () => {
      const luisRegistered = expectOk(
        await service.register({ email: 'luis@example.com', password: 'otra-clave-larga-9' }),
      );
      const anaSession = await signUpVerified('ana@example.com');

      await service.logout(anaSession.session.sessionId);

      expect(
        await service.login({ email: 'luis@example.com', password: 'otra-clave-larga-9' }),
      ).toEqual({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
      expect(luisRegistered.user.id).not.toBe(anaSession.user.id);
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
