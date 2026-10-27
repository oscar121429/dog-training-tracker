import { describe, expect, it, vi } from 'vitest';
import {
  createSecurityLogger,
  requestLogFields,
  type SecurityLogFields,
  type SecurityLogSink,
} from './securityLog.js';

const createSink = () => {
  const lines: { level: 'info' | 'warn'; line: string }[] = [];
  const sink: SecurityLogSink = {
    info: (line) => lines.push({ level: 'info', line }),
    warn: (line) => lines.push({ level: 'warn', line }),
  };
  return { sink, lines };
};

const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('createSecurityLogger', () => {
  it('escribe una línea JSON con hora, nivel, evento y los campos permitidos', () => {
    const { sink, lines } = createSink();
    createSecurityLogger(sink).log('register_succeeded', {
      method: 'POST',
      path: '/api/auth/register',
      status: 201,
      userId: USER_ID,
    });

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]?.line ?? '');
    expect(entry).toMatchObject({
      level: 'info',
      event: 'register_succeeded',
      method: 'POST',
      path: '/api/auth/register',
      status: 201,
      userId: USER_ID,
    });
    expect(new Date(entry.time).toString()).not.toBe('Invalid Date');
  });

  it('usa el nivel warn para rechazos y info para éxitos', () => {
    const { sink, lines } = createSink();
    const logger = createSecurityLogger(sink);
    logger.log('origin_rejected');
    logger.log('unsupported_media_type');
    logger.log('validation_failed');
    logger.log('register_email_taken');
    logger.log('register_password_too_common');
    logger.log('register_succeeded');

    expect(lines.map((entry) => entry.level)).toEqual([
      'warn',
      'warn',
      'warn',
      'warn',
      'warn',
      'info',
    ]);
  });

  it('descarta cualquier campo que no esté en la lista blanca (contraseñas, cookies, tokens...)', () => {
    const { sink, lines } = createSink();
    const sneaky = {
      method: 'POST',
      path: '/api/auth/register',
      password: 'una-clave-larga-123',
      passwordHash: '$argon2id$v=19$m=65536,t=3,p=1$abc$def',
      cookie: 'dogapp_sid=AAAA',
      sessionId: 'A'.repeat(43),
      csrfToken: 'token-csrf-secreto',
      headers: { authorization: 'Bearer secreto', cookie: 'x=y' },
      body: { email: 'ana@example.com', password: 'una-clave-larga-123' },
      email: 'ana@example.com',
    } as unknown as SecurityLogFields;

    createSecurityLogger(sink).log('validation_failed', sneaky);

    const line = lines[0]?.line ?? '';
    for (const secret of [
      'una-clave-larga-123',
      'argon2id',
      'dogapp_sid',
      'AAAA',
      'token-csrf-secreto',
      'Bearer secreto',
      'ana@example.com',
    ]) {
      expect(line).not.toContain(secret);
    }
    expect(Object.keys(JSON.parse(line)).sort()).toEqual(
      ['event', 'level', 'method', 'path', 'time'].sort(),
    );
  });

  it('omite valores con formato inválido (método, userId que no es UUID, estado no entero)', () => {
    const { sink, lines } = createSink();
    createSecurityLogger(sink).log('register_succeeded', {
      method: 'post; DROP',
      userId: 'ana@example.com',
      status: 20.5,
    });
    expect(Object.keys(JSON.parse(lines[0]?.line ?? '')).sort()).toEqual(
      ['event', 'level', 'time'].sort(),
    );
  });

  it('trunca la ruta y el origen', () => {
    const { sink, lines } = createSink();
    createSecurityLogger(sink).log('origin_rejected', {
      path: `/api/${'a'.repeat(500)}`,
      origin: `https://${'b'.repeat(500)}`,
    });
    const entry = JSON.parse(lines[0]?.line ?? '');
    expect(entry.path).toHaveLength(200);
    expect(entry.origin).toHaveLength(100);
  });

  it('una línea por evento: los saltos de línea del contenido quedan escapados', () => {
    const { sink, lines } = createSink();
    createSecurityLogger(sink).log('origin_rejected', {
      origin: 'https://x.com\nINJECTED {"a":1}',
    });
    const line = lines[0]?.line ?? '';
    expect(line).not.toContain('\n');
    expect(JSON.parse(line).origin).toBe('https://x.com\nINJECTED {"a":1}');
  });

  it('un fallo del destino del log no interrumpe la petición', () => {
    const sink: SecurityLogSink = {
      info: () => {
        throw new Error('disco lleno');
      },
      warn: () => {
        throw new Error('disco lleno');
      },
    };
    const logger = createSecurityLogger(sink);
    expect(() => logger.log('origin_rejected')).not.toThrow();
    expect(() => logger.log('register_succeeded')).not.toThrow();
  });

  it('por defecto escribe en la consola', () => {
    const info = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = createSecurityLogger();
    logger.log('register_succeeded');
    logger.log('origin_rejected');
    expect(info).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    info.mockRestore();
    warn.mockRestore();
  });
});

describe('requestLogFields', () => {
  it('toma método y ruta, sin la cadena de consulta', () => {
    expect(
      requestLogFields({ method: 'POST', originalUrl: '/api/auth/register?token=secreto&x=1' }),
    ).toEqual({ method: 'POST', path: '/api/auth/register' });
  });
});
