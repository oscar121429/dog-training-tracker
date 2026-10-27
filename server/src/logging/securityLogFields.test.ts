import { describe, expect, it } from 'vitest';
import {
  createSecurityLogger,
  errorCodeOf,
  type SecurityEvent,
  type SecurityLogFields,
  type SecurityLogSink,
} from './securityLog.js';

const ALL_EVENTS: readonly SecurityEvent[] = [
  'origin_rejected',
  'unsupported_media_type',
  'validation_failed',
  'register_email_taken',
  'register_password_too_common',
  'register_succeeded',
  'login_succeeded',
  'login_failed',
  'logout_succeeded',
  'csrf_rejected',
  'rate_limited',
  'session_revocation_failed',
  'session_purged',
  'session_purge_failed',
];

const record = (event: SecurityEvent, fields: SecurityLogFields) => {
  const lines: { level: 'info' | 'warn'; line: string }[] = [];
  const sink: SecurityLogSink = {
    info: (line) => lines.push({ level: 'info', line }),
    warn: (line) => lines.push({ level: 'warn', line }),
  };
  createSecurityLogger(sink).log(event, fields);
  return lines;
};

const allFields: SecurityLogFields = {
  method: 'POST',
  path: '/api/auth/login',
  status: 401,
  userId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  origin: 'https://evil.example',
  ip: '203.0.113.7',
  emailId: '0123456789abcdef',
  limiter: 'login_ip',
  errorCode: '57P01',
  count: 3,
};

const keysOf = (event: SecurityEvent): string[] => {
  const entry = JSON.parse(record(event, allFields)[0]?.line ?? '');
  return Object.keys(entry)
    .filter((key) => !['time', 'level', 'event'].includes(key))
    .sort();
};

describe('niveles de los eventos de autenticación', () => {
  it('los fallos y rechazos son warn; los éxitos y el mantenimiento correcto, info', () => {
    const levels = Object.fromEntries(
      ALL_EVENTS.map((event) => [event, record(event, {})[0]?.level]),
    );
    expect(levels).toEqual({
      origin_rejected: 'warn',
      unsupported_media_type: 'warn',
      validation_failed: 'warn',
      register_email_taken: 'warn',
      register_password_too_common: 'warn',
      register_succeeded: 'info',
      login_succeeded: 'info',
      login_failed: 'warn',
      logout_succeeded: 'info',
      csrf_rejected: 'warn',
      rate_limited: 'warn',
      session_revocation_failed: 'warn',
      session_purged: 'info',
      session_purge_failed: 'warn',
    });
  });
});

describe('campos permitidos por evento', () => {
  it('la IP solo se registra en login_failed, rate_limited y csrf_rejected', () => {
    const withIp = ALL_EVENTS.filter((event) => keysOf(event).includes('ip')).sort();
    expect(withIp).toEqual(['csrf_rejected', 'login_failed', 'rate_limited']);
  });

  it('el identificador del correo solo se registra en login_failed y rate_limited', () => {
    const withEmailId = ALL_EVENTS.filter((event) => keysOf(event).includes('emailId')).sort();
    expect(withEmailId).toEqual(['login_failed', 'rate_limited']);
  });

  it('cada evento admite exactamente sus campos', () => {
    expect(keysOf('login_failed')).toEqual(['emailId', 'ip', 'method', 'path', 'status']);
    expect(keysOf('csrf_rejected')).toEqual(['ip', 'method', 'path', 'status', 'userId']);
    expect(keysOf('rate_limited')).toEqual([
      'emailId',
      'ip',
      'limiter',
      'method',
      'path',
      'status',
    ]);
    expect(keysOf('login_succeeded')).toEqual(['method', 'path', 'status', 'userId']);
    expect(keysOf('logout_succeeded')).toEqual(['method', 'path', 'status', 'userId']);
    expect(keysOf('register_succeeded')).toEqual(['method', 'path', 'status', 'userId']);
    expect(keysOf('session_purged')).toEqual(['count', 'method', 'path', 'status']);
    expect(keysOf('session_purge_failed')).toEqual(['errorCode', 'method', 'path', 'status']);
    expect(keysOf('session_revocation_failed')).toEqual(['errorCode', 'method', 'path', 'status']);
    expect(keysOf('origin_rejected')).toEqual(['method', 'origin', 'path', 'status']);
    expect(keysOf('validation_failed')).toEqual(['method', 'path', 'status']);
  });

  it('descarta valores con formato inválido en ip, emailId, limiter, errorCode y count', () => {
    const rejected = [
      record('rate_limited', {
        ip: 'ana@example.com',
        emailId: 'ana@example.com',
        limiter: 'Login IP; DROP',
      }),
      record('session_purge_failed', { errorCode: 'mensaje con espacios y datos' }),
      record('session_purged', { count: -1 }),
    ];
    for (const lines of rejected) {
      expect(Object.keys(JSON.parse(lines[0]?.line ?? '')).sort()).toEqual([
        'event',
        'level',
        'time',
      ]);
    }
    expect(JSON.stringify(rejected)).not.toContain('ana@example.com');
  });

  it('acepta direcciones IPv4, IPv6 y IPv4 mapeada', () => {
    const ips = ['203.0.113.7', '2001:db8::1', '::ffff:127.0.0.1'].map(
      (ip) => JSON.parse(record('login_failed', { ip })[0]?.line ?? '').ip,
    );
    expect(ips).toEqual(['203.0.113.7', '2001:db8::1', '::ffff:127.0.0.1']);
  });
});

describe('errorCodeOf', () => {
  it('usa el code de PostgreSQL u otro código textual', () => {
    expect(errorCodeOf(Object.assign(new Error('mensaje con datos'), { code: '57P01' }))).toBe(
      '57P01',
    );
  });

  it('sin código usa el nombre del error, nunca el mensaje', () => {
    expect(errorCodeOf(new TypeError('contiene ana@example.com y una contraseña'))).toBe(
      'TypeError',
    );
  });

  it('con valores que no son errores o con códigos raros devuelve "unknown"', () => {
    expect(errorCodeOf('texto')).toBe('unknown');
    expect(errorCodeOf(undefined)).toBe('unknown');
    const odd = Object.assign(new Error('x'), { code: 'con espacios', name: 'con espacios' });
    expect(errorCodeOf(odd)).toBe('unknown');
  });
});
