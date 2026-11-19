import { describe, expect, it, vi } from 'vitest';
import type { EmailMessage, Mailer, SendEmailResult } from '../email/mailer.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import type { AuthRepositories } from './authService.js';
import type { BackgroundTasks } from './backgroundTasks.js';
import type { UserRepository } from './userRepository.js';
import type { VerificationTokenRepository } from './verificationTokenRepository.js';
import { createVerificationService } from './verificationService.js';
import { generateVerificationToken, hashVerificationToken } from './verificationTokens.js';
import { createWaitUntilBackgroundTasks } from './waitUntilTasks.js';

const APP_ORIGIN = 'https://app.example.com';
const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const EMAIL = 'ana@example.com';
const EXPIRES_AT = new Date('2030-07-15T12:00:00.000Z');

type Mocked<T> = { [K in keyof T]: ReturnType<typeof vi.fn> & T[K] };

const setup = (
  options: {
    mailerResult?: SendEmailResult;
    generated?: string;
    appOrigin?: string;
    background?: BackgroundTasks;
  } = {},
) => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  const events: string[] = [];

  const sent: EmailMessage[] = [];
  const mailer: Mailer & { send: ReturnType<typeof vi.fn> } = {
    send: vi.fn(async (message: EmailMessage): Promise<SendEmailResult> => {
      sent.push(message);
      return options.mailerResult ?? { ok: true };
    }),
  };

  const users: Mocked<UserRepository> = {
    create: vi.fn(async () => null),
    findCredentialsByEmail: vi.fn(async () => null),
    findByEmail: vi.fn(async () => null),
    markEmailVerified: vi.fn(async () => {
      events.push('mark');
      return true;
    }),
    updatePasswordHash: vi.fn(async () => true),
  };
  const tokens: Mocked<VerificationTokenRepository> = {
    create: vi.fn(async () => ({ expiresAt: EXPIRES_AT })),
    replaceUnconsumed: vi.fn(async () => ({ issued: true as const, expiresAt: EXPIRES_AT })),
    consume: vi.fn(async () => {
      events.push('consume');
      return null;
    }),
  };
  const runInTransaction = async <T>(fn: (repositories: AuthRepositories) => Promise<T>) => {
    events.push('tx:begin');
    try {
      const result = await fn({
        users,
        sessions: {} as AuthRepositories['sessions'],
        verificationTokens: tokens,
      });
      events.push('tx:commit');
      return result;
    } catch (error) {
      events.push('tx:rollback');
      throw error;
    }
  };

  const service = createVerificationService({
    users,
    runInTransaction,
    mailer,
    appOrigin: options.appOrigin ?? APP_ORIGIN,
    logger,
    ...(options.generated ? { generateToken: () => options.generated as string } : {}),
    ...(options.background ? { background: options.background } : {}),
  });
  return { service, users, tokens, mailer, sent, lines, events };
};

const parsedLines = (lines: string[]) => lines.map((line) => JSON.parse(line));

describe('deliver', () => {
  const token = generateVerificationToken();

  it('envía el correo de verificación al destinatario con el enlace de la web', async () => {
    const { service, sent, lines } = setup();

    const result = await service.deliver({ userId: USER_ID, email: EMAIL, token });

    expect(result).toEqual({ delivered: true });
    expect(sent).toHaveLength(1);
    const [message] = sent;
    expect(message?.to).toBe(EMAIL);
    expect(message?.subject).toBe('Verifica tu correo electrónico en Evolución Canina');
    const link = `${APP_ORIGIN}/verify-email#token=${token}`;
    expect(message?.html).toContain(link);
    expect(message?.text).toContain(link);
    expect(message?.html).toContain('caduca en 24 horas');
    expect(parsedLines(lines)).toEqual([
      expect.objectContaining({ event: 'verification_email_sent', level: 'info', userId: USER_ID }),
    ]);
  });

  it('el registro de seguridad no contiene el correo, el token ni el enlace', async () => {
    const { service, lines } = setup();
    await service.deliver({ userId: USER_ID, email: EMAIL, token });
    const text = lines.join('\n');
    for (const secret of [EMAIL, token, 'verify-email', APP_ORIGIN, 'Evolución']) {
      expect(text).not.toContain(secret);
    }
  });

  it('proveedor no configurado: no entrega, registra "skipped" y no lanza', async () => {
    const { service, lines } = setup({ mailerResult: { ok: false, reason: 'not_configured' } });

    const result = await service.deliver({ userId: USER_ID, email: EMAIL, token });

    expect(result).toEqual({ delivered: false });
    expect(parsedLines(lines)).toEqual([
      expect.objectContaining({
        event: 'verification_email_skipped',
        level: 'warn',
        userId: USER_ID,
      }),
    ]);
  });

  it('error del proveedor: no entrega y registra solo el código del error', async () => {
    const { service, lines } = setup({
      mailerResult: { ok: false, reason: 'provider_error', errorCode: 'rate_limit_exceeded' },
    });

    const result = await service.deliver({ userId: USER_ID, email: EMAIL, token });

    expect(result).toEqual({ delivered: false });
    expect(parsedLines(lines)).toEqual([
      expect.objectContaining({
        event: 'verification_email_failed',
        level: 'warn',
        userId: USER_ID,
        errorCode: 'rate_limit_exceeded',
      }),
    ]);
    expect(lines.join('\n')).not.toContain(EMAIL);
  });

  it('si el proveedor lanza una excepción, no se propaga (el registro no se rompe)', async () => {
    const { service, mailer, lines } = setup();
    mailer.send.mockRejectedValue(
      Object.assign(new Error(`fallo con ${EMAIL} y ${token}`), { code: 'ECONNRESET' }),
    );

    const result = await service.deliver({ userId: USER_ID, email: EMAIL, token });

    expect(result).toEqual({ delivered: false });
    expect(parsedLines(lines)[0]).toMatchObject({
      event: 'verification_email_failed',
      errorCode: 'ECONNRESET',
    });
    expect(lines.join('\n')).not.toContain(EMAIL);
    expect(lines.join('\n')).not.toContain(token);
  });

  it('si no se puede construir el correo (origen mal configurado), no lanza ni envía y registra el fallo', async () => {
    const { service, mailer, lines } = setup({ appOrigin: 'esto-no-es-un-origen' });

    const result = await service.deliver({ userId: USER_ID, email: EMAIL, token });

    expect(result).toEqual({ delivered: false });
    expect(mailer.send).not.toHaveBeenCalled();
    expect(parsedLines(lines)).toEqual([
      expect.objectContaining({ event: 'verification_email_failed', userId: USER_ID }),
    ]);
    expect(lines.join('\n')).not.toContain(token);
  });
});

describe('verify', () => {
  const token = generateVerificationToken();

  it('token válido: consume y marca el correo como verificado en UNA transacción', async () => {
    const { service, tokens, users, events } = setup();
    tokens.consume.mockImplementation(async () => {
      events.push('consume');
      return { userId: USER_ID };
    });

    const result = await service.verify(token);

    expect(result).toEqual({ ok: true, userId: USER_ID });
    expect(events).toEqual(['tx:begin', 'consume', 'mark', 'tx:commit']);
    expect(tokens.consume.mock.calls[0]?.[0].equals(hashVerificationToken(token))).toBe(true);
    expect(users.markEmailVerified).toHaveBeenCalledExactlyOnceWith(USER_ID);
  });

  it('token desconocido, usado, invalidado o caducado (consume devuelve null): inválido y no se verifica nada', async () => {
    const { service, users, events } = setup();

    const result = await service.verify(token);

    expect(result).toEqual({ ok: false, error: 'INVALID_TOKEN' });
    expect(users.markEmailVerified).not.toHaveBeenCalled();
    expect(events).toEqual(['tx:begin', 'consume', 'tx:commit']);
  });

  it.each([
    undefined,
    null,
    42,
    {},
    [],
    '',
    'corto',
    'A'.repeat(44),
    `${'A'.repeat(42)}B`,
    '../../etc/passwd',
  ])(
    'formato inválido (%j): inválido sin abrir transacción ni consultar la base de datos',
    async (value) => {
      const { service, tokens, events } = setup();

      await expect(service.verify(value)).resolves.toEqual({ ok: false, error: 'INVALID_TOKEN' });

      expect(tokens.consume).not.toHaveBeenCalled();
      expect(events).toEqual([]);
    },
  );

  it('si falla marcar el correo, la transacción se deshace (el token NO queda consumido) y el error se propaga', async () => {
    const { service, tokens, users, events } = setup();
    tokens.consume.mockImplementation(async () => {
      events.push('consume');
      return { userId: USER_ID };
    });
    users.markEmailVerified.mockRejectedValue(new Error('base de datos caída'));

    await expect(service.verify(token)).rejects.toThrow('base de datos caída');
    expect(events).toEqual(['tx:begin', 'consume', 'tx:rollback']);
  });
});

describe('requestResend', () => {
  const unverified = { id: USER_ID, email: EMAIL, emailVerified: false };

  it('con tareas de waitUntil: responde de inmediato y entrega a la plataforma el trabajo del reenvío', async () => {
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const background = createWaitUntilBackgroundTasks(() => {}, waitUntil);
    const { service, users, mailer } = setup({ background });
    users.findByEmail.mockResolvedValue(unverified);

    service.requestResend(EMAIL);

    // Inmediato (no revela por tiempo si la cuenta existe) y la plataforma recibe la promesa a esperar.
    expect(users.findByEmail).not.toHaveBeenCalled();
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0]?.[0];
    expect(users.findByEmail).toHaveBeenCalledWith(EMAIL);
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });

  it('con tareas de waitUntil: un fallo del reenvío no rechaza la promesa de la plataforma', async () => {
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const background = createWaitUntilBackgroundTasks(() => {}, waitUntil);
    const { service, users } = setup({ background });
    users.findByEmail.mockRejectedValue(new Error('base de datos caída'));

    service.requestResend(EMAIL);

    await expect(waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined();
  });

  it('es inmediato: no hace ninguna consulta ni envío antes de devolver el control', async () => {
    const { service, users, mailer } = setup();
    users.findByEmail.mockResolvedValue(unverified);

    const returned = service.requestResend(EMAIL);

    expect(returned).toBeUndefined();
    expect(users.findByEmail).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
    await service.drain();
    expect(users.findByEmail).toHaveBeenCalledWith(EMAIL);
  });

  it('cuenta sin verificar: invalida los tokens anteriores, crea uno nuevo y envía el correo', async () => {
    const generated = generateVerificationToken();
    const { service, users, tokens, sent, lines } = setup({ generated });
    users.findByEmail.mockResolvedValue(unverified);

    service.requestResend(EMAIL);
    await service.drain();

    expect(tokens.replaceUnconsumed).toHaveBeenCalledTimes(1);
    const call = tokens.replaceUnconsumed.mock.calls[0]?.[0];
    expect(call?.userId).toBe(USER_ID);
    expect(call?.tokenHash.equals(hashVerificationToken(generated))).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(EMAIL);
    expect(sent[0]?.html).toContain(`#token=${generated}`);
    expect(parsedLines(lines).map((entry) => entry.event)).toEqual(['verification_email_sent']);
  });

  it('cuenta inexistente: no hace nada más (ni transacción ni correo ni registro)', async () => {
    const { service, users, tokens, mailer, lines, events } = setup();
    users.findByEmail.mockResolvedValue(null);

    service.requestResend('nadie@example.com');
    await service.drain();

    expect(tokens.replaceUnconsumed).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
    expect(events).toEqual([]);
  });

  it('cuenta ya verificada: no hace nada más', async () => {
    const { service, users, tokens, mailer } = setup();
    users.findByEmail.mockResolvedValue({ ...unverified, emailVerified: true });

    service.requestResend(EMAIL);
    await service.drain();

    expect(tokens.replaceUnconsumed).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('en enfriamiento (ya se emitió un token hace menos de un minuto): se ignora y no se envía', async () => {
    const { service, users, tokens, mailer } = setup();
    users.findByEmail.mockResolvedValue(unverified);
    tokens.replaceUnconsumed.mockResolvedValue({ issued: false, reason: 'cooldown' });

    service.requestResend(EMAIL);
    await service.drain();

    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('si el proveedor falla, no se propaga: se registra el fallo sin datos y queda reintentable', async () => {
    const { service, users, lines } = setup({
      mailerResult: { ok: false, reason: 'provider_error', errorCode: 'application_error' },
    });
    users.findByEmail.mockResolvedValue(unverified);

    service.requestResend(EMAIL);
    await expect(service.drain()).resolves.toBeUndefined();

    expect(parsedLines(lines)).toEqual([
      expect.objectContaining({
        event: 'verification_email_failed',
        errorCode: 'application_error',
      }),
    ]);
    expect(lines.join('\n')).not.toContain(EMAIL);
  });

  it('un fallo de la base de datos en segundo plano se registra (solo el código) y no tumba el proceso', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { service, users, lines } = setup();
      users.findByEmail.mockRejectedValue(
        Object.assign(new Error(`conexión rechazada para ${EMAIL}`), { code: '57P01' }),
      );

      service.requestResend(EMAIL);
      await service.drain();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(parsedLines(lines)).toEqual([
        expect.objectContaining({
          event: 'verification_resend_failed',
          level: 'warn',
          errorCode: '57P01',
        }),
      ]);
      expect(lines.join('\n')).not.toContain(EMAIL);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('la respuesta es idéntica y síncrona exista o no la cuenta (no hay forma de distinguirlas desde fuera)', async () => {
    const { service, users } = setup();
    users.findByEmail.mockResolvedValueOnce(unverified);
    users.findByEmail.mockResolvedValueOnce(null);

    const known = service.requestResend(EMAIL);
    const unknown = service.requestResend('nadie@example.com');

    expect(known).toBe(unknown);
    await service.drain();
  });

  it('dos solicitudes seguidas para la misma cuenta no emiten dos enlaces: la segunda queda en enfriamiento', async () => {
    const { service, users, tokens, mailer } = setup();
    users.findByEmail.mockResolvedValue(unverified);
    tokens.replaceUnconsumed.mockResolvedValueOnce({ issued: true, expiresAt: EXPIRES_AT });
    tokens.replaceUnconsumed.mockResolvedValueOnce({ issued: false, reason: 'cooldown' });

    service.requestResend(EMAIL);
    service.requestResend(EMAIL);
    await service.drain();

    expect(mailer.send).toHaveBeenCalledTimes(1);
  });
});
