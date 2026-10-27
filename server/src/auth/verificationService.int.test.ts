import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EmailMessage, Mailer, SendEmailResult } from '../email/mailer.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { closeTestPool, openTestPool } from '../testing/openTestPool.js';
import { resetTestDatabase } from '../testing/testDatabase.js';
import type { AuthService } from './authService.js';
import { createPostgresAuthService } from './postgresAuthService.js';
import { createPostgresVerificationService } from './postgresVerificationService.js';
import type { VerificationService } from './verificationService.js';
import { VERIFICATION_TOKEN_TTL_SECONDS } from './verificationPolicy.js';
import { generateSessionId, hashSessionId } from './sessionTokens.js';
import { generateVerificationToken, hashVerificationToken } from './verificationTokens.js';

const APP_ORIGIN = 'https://app.example.com';
const PASSWORD = 'una-clave-larga-123';
const MINUTE = 60;
const HOUR = 60 * MINUTE;

// Argon2id real en el registro (~80 ms). El proveedor de correo es SIEMPRE simulado: ningún test
// envía correos reales ni usa credenciales.
describe('verificationService con PostgreSQL de pruebas', () => {
  let pool: pg.Pool;
  let auth: AuthService;
  let verification: VerificationService;
  let mailerResult: SendEmailResult;
  const sent: EmailMessage[] = [];
  const logLines: string[] = [];

  const mailer: Mailer = {
    async send(message) {
      sent.push(message);
      return mailerResult;
    },
  };

  const rows = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await pool.query<T>(sql, values)).rows;
  const count = async (table: 'users' | 'sessions' | 'email_verification_tokens', where = 'TRUE') =>
    (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0]?.n ??
    0;

  const tokenOf = (message: EmailMessage | undefined): string => {
    const match = /#token=([A-Za-z0-9_-]{43})/.exec(message?.text ?? '');
    if (!match?.[1]) throw new Error('el correo no contiene un enlace de verificación');
    return match[1];
  };

  const isVerified = async (email: string): Promise<boolean> =>
    (
      await rows<{ v: boolean }>(
        'SELECT email_verified_at IS NOT NULL AS v FROM users WHERE email = $1',
        [email],
      )
    )[0]?.v ?? false;

  // Registra y envía el correo, como hace la ruta HTTP.
  const register = async (email = 'ana@example.com') => {
    const result = await auth.register({ email, password: PASSWORD });
    if (!result.ok) throw new Error('el registro debía funcionar');
    const delivery = await verification.deliver({
      userId: result.user.id,
      email: result.user.email,
      token: result.verificationToken,
    });
    return { ...result, delivery };
  };

  // Envejece el último token de un usuario (segundos) manteniendo created_at < expires_at.
  const ageTokens = async (
    userId: string,
    times: { createdAgo: number; expiresIn: number },
  ): Promise<void> => {
    await pool.query(
      `UPDATE email_verification_tokens
       SET created_at = now() - make_interval(secs => $2), expires_at = now() + make_interval(secs => $3)
       WHERE user_id = $1`,
      [userId, times.createdAgo, times.expiresIn],
    );
  };

  beforeAll(async () => {
    pool = await openTestPool();
    auth = await createPostgresAuthService(pool);
    verification = createPostgresVerificationService(pool, {
      mailer,
      appOrigin: APP_ORIGIN,
      logger: createSecurityLogger({
        info: (line) => logLines.push(line),
        warn: (line) => logLines.push(line),
      }),
    });
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
    sent.length = 0;
    logLines.length = 0;
    mailerResult = { ok: true };
  });

  afterAll(async () => {
    await closeTestPool(pool);
  });

  describe('registro, correo y verificación', () => {
    it('flujo completo: cuenta pendiente → correo con enlace → verificación → login posible', async () => {
      const registered = await register();

      expect(registered.delivery).toEqual({ delivered: true });
      expect(await isVerified('ana@example.com')).toBe(false);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to).toBe('ana@example.com');
      expect(sent[0]?.html).toContain(`${APP_ORIGIN}/verify-email#token=`);
      const token = tokenOf(sent[0]);
      expect(token).toBe(registered.verificationToken);

      // Antes de verificar no hay acceso.
      expect(await auth.login({ email: 'ana@example.com', password: PASSWORD })).toEqual({
        ok: false,
        error: 'EMAIL_NOT_VERIFIED',
      });

      const result = await verification.verify(token);

      expect(result).toEqual({ ok: true, userId: registered.user.id });
      expect(await isVerified('ana@example.com')).toBe(true);
      const login = await auth.login({ email: 'ana@example.com', password: PASSWORD });
      expect(login.ok).toBe(true);
      if (login.ok) {
        expect((await auth.resolveSession(login.session.sessionId))?.user.id).toBe(
          registered.user.id,
        );
      }
    });

    it('el token se consume: reutilizarlo es inválido', async () => {
      await register();
      const token = tokenOf(sent[0]);

      expect((await verification.verify(token)).ok).toBe(true);
      expect(await verification.verify(token)).toEqual({ ok: false, error: 'INVALID_TOKEN' });
      expect(await count('email_verification_tokens', 'consumed_at IS NOT NULL')).toBe(1);
    });

    it('un token inventado, malformado o de otro formato es inválido y no verifica a nadie', async () => {
      await register();

      for (const token of [
        generateVerificationToken(),
        'A'.repeat(43),
        'basura',
        '',
        undefined,
        null,
        42,
      ]) {
        expect(await verification.verify(token)).toEqual({ ok: false, error: 'INVALID_TOKEN' });
      }
      expect(await isVerified('ana@example.com')).toBe(false);
    });

    it('un token caducado (más de 24 horas) es inválido, no verifica la cuenta y no se consume', async () => {
      const registered = await register();
      const token = tokenOf(sent[0]);
      await ageTokens(registered.user.id, {
        createdAgo: VERIFICATION_TOKEN_TTL_SECONDS + HOUR,
        expiresIn: -60,
      });

      expect(await verification.verify(token)).toEqual({ ok: false, error: 'INVALID_TOKEN' });

      expect(await isVerified('ana@example.com')).toBe(false);
      expect(await count('email_verification_tokens', 'consumed_at IS NULL')).toBe(1);
    });

    it('unos segundos antes de caducar el token todavía es válido', async () => {
      const registered = await register();
      const token = tokenOf(sent[0]);
      await ageTokens(registered.user.id, {
        createdAgo: VERIFICATION_TOKEN_TTL_SECONDS - 60,
        expiresIn: 60,
      });

      expect((await verification.verify(token)).ok).toBe(true);
    });

    it('CONSUMO CONCURRENTE: con 10 verificaciones simultáneas del mismo enlace solo una tiene éxito', async () => {
      for (let round = 0; round < 3; round += 1) {
        const registered = await register(`ronda-${round}@example.com`);
        const token = registered.verificationToken;

        const results = await Promise.all(
          Array.from({ length: 10 }, () => verification.verify(token)),
        );

        expect(results.filter((result) => result.ok)).toHaveLength(1);
        expect(results.filter((result) => !result.ok)).toHaveLength(9);
        expect(await isVerified(`ronda-${round}@example.com`)).toBe(true);
      }
    });

    it('el token solo verifica a SU usuario', async () => {
      const ana = await register('ana@example.com');
      await register('luis@example.com');

      await verification.verify(ana.verificationToken);

      expect(await isVerified('ana@example.com')).toBe(true);
      expect(await isVerified('luis@example.com')).toBe(false);
    });

    it('verificar es atómico: si falla marcar la cuenta, el token NO queda consumido', async () => {
      const registered = await register();
      // Para provocar un fallo REAL al marcar la cuenta (la segunda operación de la transacción), se
      // añade temporalmente a la tabla de PRUEBAS una restricción que impide verificar usuarios.
      // NOT VALID: no comprueba las filas existentes, pero sí las actualizaciones posteriores.
      await pool.query(
        'ALTER TABLE users ADD CONSTRAINT users_fail_on_verify CHECK (email_verified_at IS NULL) NOT VALID',
      );
      try {
        await expect(verification.verify(registered.verificationToken)).rejects.toMatchObject({
          code: '23514',
        });
        expect(await count('email_verification_tokens', 'consumed_at IS NULL')).toBe(1);
        expect(await isVerified('ana@example.com')).toBe(false);
      } finally {
        await pool.query('ALTER TABLE users DROP CONSTRAINT users_fail_on_verify');
      }

      // Quitado el obstáculo, el mismo enlace sigue sirviendo.
      expect((await verification.verify(registered.verificationToken)).ok).toBe(true);
    });
  });

  describe('fallo del proveedor de correo y recuperación segura', () => {
    it('el registro NO se pierde: la cuenta y su token existen y delivered es false', async () => {
      mailerResult = { ok: false, reason: 'provider_error', errorCode: 'application_error' };

      const registered = await register();

      expect(registered.delivery).toEqual({ delivered: false });
      expect(await count('users')).toBe(1);
      expect(await count('email_verification_tokens', 'consumed_at IS NULL')).toBe(1);
      expect(await count('sessions')).toBe(0);
      expect(await isVerified('ana@example.com')).toBe(false);
      expect(JSON.parse(logLines.at(-1) ?? '')).toMatchObject({
        event: 'verification_email_failed',
        errorCode: 'application_error',
      });
    });

    it('recuperación: se pide el reenvío, el proveedor ya funciona, el enlace nuevo verifica y el que nunca llegó queda invalidado', async () => {
      mailerResult = { ok: false, reason: 'provider_error', errorCode: 'application_error' };
      const registered = await register();
      const neverDelivered = registered.verificationToken;
      expect(sent).toHaveLength(1); // el intento fallido

      // Pasa el enfriamiento y el proveedor se recupera.
      await ageTokens(registered.user.id, { createdAgo: 2 * MINUTE, expiresIn: HOUR });
      mailerResult = { ok: true };
      sent.length = 0;
      verification.requestResend('ana@example.com');
      await verification.drain();

      expect(sent).toHaveLength(1);
      const fresh = tokenOf(sent[0]);
      expect(fresh).not.toBe(neverDelivered);
      expect(await verification.verify(neverDelivered)).toEqual({
        ok: false,
        error: 'INVALID_TOKEN',
      });
      expect((await verification.verify(fresh)).ok).toBe(true);
      expect(await isVerified('ana@example.com')).toBe(true);
    });

    it('si el reenvío falla, no se propaga, queda registrado y se puede volver a intentar pasado el enfriamiento', async () => {
      const registered = await register();
      await ageTokens(registered.user.id, { createdAgo: 2 * MINUTE, expiresIn: HOUR });
      mailerResult = { ok: false, reason: 'provider_error', errorCode: 'rate_limit_exceeded' };
      sent.length = 0;

      verification.requestResend('ana@example.com');
      await expect(verification.drain()).resolves.toBeUndefined();

      expect(sent).toHaveLength(1);
      expect(JSON.parse(logLines.at(-1) ?? '')).toMatchObject({
        event: 'verification_email_failed',
        errorCode: 'rate_limit_exceeded',
      });
      // Hay un único token activo (el nuevo, aunque no llegara) y la cuenta sigue sin verificar.
      expect(await count('email_verification_tokens', 'consumed_at IS NULL')).toBe(1);

      await ageTokens(registered.user.id, { createdAgo: 2 * MINUTE, expiresIn: HOUR });
      mailerResult = { ok: true };
      sent.length = 0;
      verification.requestResend('ana@example.com');
      await verification.drain();
      expect(sent).toHaveLength(1);
      expect((await verification.verify(tokenOf(sent[0]))).ok).toBe(true);
    });

    it('un proveedor no configurado no rompe nada: delivered=false y queda registrado como omitido', async () => {
      mailerResult = { ok: false, reason: 'not_configured' };

      const registered = await register();

      expect(registered.delivery).toEqual({ delivered: false });
      expect(JSON.parse(logLines.at(-1) ?? '')).toMatchObject({
        event: 'verification_email_skipped',
      });
      expect(await count('users')).toBe(1);
    });
  });

  describe('reenvío', () => {
    it('cuenta inexistente: no crea nada ni envía nada (e igual de silencioso que una existente)', async () => {
      verification.requestResend('nadie@example.com');
      await verification.drain();

      expect(sent).toHaveLength(0);
      expect(await count('users')).toBe(0);
      expect(await count('email_verification_tokens')).toBe(0);
      expect(logLines).toEqual([]);
    });

    it('cuenta ya verificada: no envía nada ni crea tokens', async () => {
      const registered = await register();
      await verification.verify(registered.verificationToken);
      sent.length = 0;
      const before = await count('email_verification_tokens');

      verification.requestResend('ana@example.com');
      await verification.drain();

      expect(sent).toHaveLength(0);
      expect(await count('email_verification_tokens')).toBe(before);
    });

    it('INVALIDA los tokens anteriores: el enlace viejo deja de servir y solo vale el nuevo', async () => {
      const registered = await register();
      const oldToken = registered.verificationToken;
      await ageTokens(registered.user.id, { createdAgo: 2 * MINUTE, expiresIn: HOUR });
      sent.length = 0;

      verification.requestResend('ana@example.com');
      await verification.drain();

      expect(sent).toHaveLength(1);
      const newToken = tokenOf(sent[0]);
      expect(newToken).not.toBe(oldToken);
      expect(await count('email_verification_tokens', 'consumed_at IS NULL')).toBe(1);
      expect(await verification.verify(oldToken)).toEqual({ ok: false, error: 'INVALID_TOKEN' });
      expect((await verification.verify(newToken)).ok).toBe(true);
    });

    it('ENFRIAMIENTO: varias solicitudes seguidas solo envían un correo y no multiplican los enlaces válidos', async () => {
      const registered = await register();
      await ageTokens(registered.user.id, { createdAgo: 2 * MINUTE, expiresIn: HOUR });
      sent.length = 0;

      for (let i = 0; i < 6; i += 1) verification.requestResend('ana@example.com');
      await verification.drain();

      expect(sent).toHaveLength(1);
      expect(await count('email_verification_tokens', 'consumed_at IS NULL')).toBe(1);
    });

    it('justo después del registro, un reenvío inmediato se ignora (enfriamiento) y el primer enlace sigue valiendo', async () => {
      const registered = await register();
      sent.length = 0;

      verification.requestResend('ana@example.com');
      await verification.drain();

      expect(sent).toHaveLength(0);
      expect((await verification.verify(registered.verificationToken)).ok).toBe(true);
    });

    it('el correo se busca normalizado (mayúsculas y espacios ya los normaliza Zod; citext cubre las mayúsculas)', async () => {
      const registered = await register();
      await ageTokens(registered.user.id, { createdAgo: 2 * MINUTE, expiresIn: HOUR });
      sent.length = 0;

      verification.requestResend('ANA@EXAMPLE.COM');
      await verification.drain();

      expect(sent).toHaveLength(1);
      expect(sent[0]?.to).toBe('ana@example.com');
    });

    it('un fallo de la base de datos en segundo plano no se propaga y se registra solo el código', async () => {
      const brokenPool = await openTestPool();
      const broken = createPostgresVerificationService(brokenPool, {
        mailer,
        appOrigin: APP_ORIGIN,
        logger: createSecurityLogger({
          info: (line) => logLines.push(line),
          warn: (line) => logLines.push(line),
        }),
      });
      await brokenPool.end();

      broken.requestResend('ana@example.com');
      await expect(broken.drain()).resolves.toBeUndefined();

      expect(JSON.parse(logLines.at(-1) ?? '')).toMatchObject({
        event: 'verification_resend_failed',
        level: 'warn',
      });
      expect(logLines.join('\n')).not.toContain('ana@example.com');
    });
  });

  describe('sesiones y cuentas sin verificar', () => {
    it('una cuenta sin verificar nunca obtiene sesión: ni al registrarse, ni con la contraseña correcta', async () => {
      await register();

      expect(await count('sessions')).toBe(0);
      expect(await auth.login({ email: 'ana@example.com', password: PASSWORD })).toEqual({
        ok: false,
        error: 'EMAIL_NOT_VERIFIED',
      });
      expect(await count('sessions')).toBe(0);
    });

    it('usuario no verificado frente a verificado: solo el verificado inicia sesión', async () => {
      const ana = await register('ana@example.com');
      await register('luis@example.com');
      await verification.verify(ana.verificationToken);

      const anaLogin = await auth.login({ email: 'ana@example.com', password: PASSWORD });
      const luisLogin = await auth.login({ email: 'luis@example.com', password: PASSWORD });

      expect(anaLogin.ok).toBe(true);
      expect(luisLogin).toEqual({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
      expect(await count('sessions')).toBe(1);
    });

    it('las sesiones creadas ANTES de existir la verificación para una cuenta que sigue sin verificar no se resuelven', async () => {
      // Cuenta antigua: sesión en la base de datos, correo sin verificar (p. ej. datos previos a la migración).
      const registered = await register();
      const sessionId = generateSessionId();
      await pool.query(
        `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at)
         VALUES ($1, $2, 'csrf', now() + interval '30 days')`,
        [hashSessionId(sessionId), registered.user.id],
      );

      expect(await auth.resolveSession(sessionId)).toBeNull();
    });
  });

  describe('datos y registros sin filtraciones', () => {
    it('en la base de datos solo hay hashes de token, y el registro de seguridad no contiene tokens, enlaces ni correos', async () => {
      const registered = await register();
      await ageTokens(registered.user.id, { createdAgo: 2 * MINUTE, expiresIn: HOUR });
      verification.requestResend('ana@example.com');
      await verification.drain();
      const fresh = tokenOf(sent.at(-1));
      await verification.verify(fresh);
      await verification.verify(fresh);

      const dump = JSON.stringify(await rows('SELECT * FROM email_verification_tokens'));
      for (const token of [registered.verificationToken, fresh]) {
        expect(dump).not.toContain(token);
        expect(
          (
            await rows('SELECT 1 FROM email_verification_tokens WHERE token_hash = $1', [
              hashVerificationToken(token),
            ])
          ).length,
        ).toBeLessThanOrEqual(1);
      }
      const logs = logLines.join('\n');
      for (const secret of [
        registered.verificationToken,
        fresh,
        'ana@example.com',
        'verify-email',
        APP_ORIGIN,
        PASSWORD,
      ]) {
        expect(logs).not.toContain(secret);
      }
      const events = logLines.map((line) => JSON.parse(line).event);
      expect(events).toContain('verification_email_sent');
    });
  });
});
