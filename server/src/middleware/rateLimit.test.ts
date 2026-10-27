import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmailLogId } from '../logging/emailLogId.js';
import { createSecurityLogger } from '../logging/securityLog.js';
import { DEFAULT_RATE_LIMITS, createRateLimiters, type RateLimitSettings } from './rateLimit.js';

const LONG = 60 * 60 * 1000;
const emailLogId = createEmailLogId('k'.repeat(32));

const settingsWith = (overrides: Partial<RateLimitSettings> = {}): RateLimitSettings => ({
  registerPerIp: { windowMs: LONG, limit: 2 },
  loginPerIp: { windowMs: LONG, limit: 3 },
  loginFailuresPerEmailIp: { windowMs: LONG, limit: 2 },
  resendPerIp: { windowMs: LONG, limit: 2 },
  resendPerEmailIp: { windowMs: LONG, limit: 2 },
  verifyPerIp: { windowMs: LONG, limit: 2 },
  ...overrides,
});

const setup = (options: { settings?: RateLimitSettings; trustProxy?: false | number } = {}) => {
  const lines: string[] = [];
  const logger = createSecurityLogger({ info: (l) => lines.push(l), warn: (l) => lines.push(l) });
  const limiters = createRateLimiters(options.settings ?? settingsWith(), { logger, emailLogId });
  const app = express();
  app.set('trust proxy', options.trustProxy ?? false);
  app.post('/register', limiters.registerIp, (_req, res) => {
    res.status(201).json({ ok: true });
  });
  app.post('/resend-ip', limiters.resendIp, (_req, res) => {
    res.status(202).json({ status: 'accepted' });
  });
  app.post('/verify-ip', limiters.verifyIp, (_req, res) => {
    res.status(400).json({});
  });
  app.use(express.json());
  // Reenvío simulado: SIEMPRE 202 (exista o no la cuenta), como el real.
  app.post('/resend', limiters.resendEmailIp, (_req, res) => {
    res.status(202).json({ status: 'accepted' });
  });
  app.post('/login-ip', limiters.loginIp, (_req, res) => {
    res.status(200).json({ ok: true });
  });
  // Login simulado: la contraseña "bien" es correcta; cualquier otra falla con 401.
  app.post('/login', limiters.loginEmailIp, (req, res) => {
    res.status(req.body?.password === 'bien' ? 200 : 401).json({});
  });
  return { app, lines };
};

const post = (app: express.Express, path: string, body: object = {}, ip?: string) => {
  const req = request(app).post(path).set('Content-Type', 'application/json');
  return (ip === undefined ? req : req.set('X-Forwarded-For', ip)).send(JSON.stringify(body));
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('valores por defecto', () => {
  it('son los aprobados: 5 registros/hora por IP, 10 logins/15 min por IP, 5 fallos/15 min por correo+IP, 5 reenvíos/hora por IP, 3 por correo+IP y 10 verificaciones/15 min por IP', () => {
    expect(DEFAULT_RATE_LIMITS).toEqual({
      registerPerIp: { windowMs: 3_600_000, limit: 5 },
      loginPerIp: { windowMs: 900_000, limit: 10 },
      loginFailuresPerEmailIp: { windowMs: 900_000, limit: 5 },
      resendPerIp: { windowMs: 3_600_000, limit: 5 },
      resendPerEmailIp: { windowMs: 3_600_000, limit: 3 },
      verifyPerIp: { windowMs: 900_000, limit: 10 },
    });
  });
});

describe('límite de registro por IP', () => {
  it('permite hasta el límite y responde 429 genérico a partir de ahí', async () => {
    const { app } = setup();

    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await post(app, '/register')).status);

    expect(statuses).toEqual([201, 201, 429, 429]);
  });

  it('la respuesta 429 es genérica y lleva Retry-After y las cabeceras estándar', async () => {
    const { app } = setup();
    await post(app, '/register');
    await post(app, '/register');

    const response = await post(app, '/register');

    expect(response.status).toBe(429);
    expect(response.body).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'Demasiados intentos. Inténtalo de nuevo más tarde',
      },
    });
    const retryAfter = Number(response.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(LONG / 1000);
    expect(response.headers['ratelimit']).toMatch(/limit=2, remaining=0, reset=\d+/);
    expect(response.headers['ratelimit-policy']).toBe('2;w=3600');
    expect(response.headers['x-ratelimit-limit']).toBeUndefined();
    expect(response.headers['x-ratelimit-remaining']).toBeUndefined();
  });

  it('cuenta todas las peticiones, también las que terminan con error', async () => {
    const failing = express();
    const limiters = createRateLimiters(settingsWith(), {
      logger: createSecurityLogger({ info() {}, warn() {} }),
      emailLogId,
    });
    failing.post('/register', limiters.registerIp, (_req, res) => {
      res.status(409).json({});
    });

    const statuses = [
      (await request(failing).post('/register')).status,
      (await request(failing).post('/register')).status,
      (await request(failing).post('/register')).status,
    ];

    expect(statuses).toEqual([409, 409, 429]);
  });

  it('IPs distintas tienen cupos independientes (con proxy de confianza)', async () => {
    const { app } = setup({ trustProxy: 1 });

    expect((await post(app, '/register', {}, '203.0.113.1')).status).toBe(201);
    expect((await post(app, '/register', {}, '203.0.113.1')).status).toBe(201);
    expect((await post(app, '/register', {}, '203.0.113.1')).status).toBe(429);
    expect((await post(app, '/register', {}, '203.0.113.2')).status).toBe(201);
  });

  it('sin proxy de confianza ignora X-Forwarded-For: no se puede esquivar el límite falsificando la IP', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app } = setup({ trustProxy: false });

    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push((await post(app, '/register', {}, `203.0.113.${i + 1}`)).status);
    }

    expect(statuses).toEqual([201, 201, 429, 429]);
  });

  it('las direcciones IPv6 del mismo bloque comparten cupo', async () => {
    const { app } = setup({ trustProxy: 1 });

    expect((await post(app, '/register', {}, '2001:db8:1:2::1')).status).toBe(201);
    expect((await post(app, '/register', {}, '2001:db8:1:2::2')).status).toBe(201);
    expect((await post(app, '/register', {}, '2001:db8:1:2::3')).status).toBe(429);
    expect((await post(app, '/register', {}, '2001:db8:9:9::1')).status).toBe(201);
  });

  it('el cupo se renueva al terminar la ventana', async () => {
    const { app } = setup({
      settings: settingsWith({ registerPerIp: { windowMs: 1000, limit: 1 } }),
    });

    expect((await post(app, '/register')).status).toBe(201);
    expect((await post(app, '/register')).status).toBe(429);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await post(app, '/register')).status).toBe(201);
  });
});

describe('límite de login por IP', () => {
  it('permite hasta 3 (valor de prueba) y después responde 429', async () => {
    const { app } = setup();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await post(app, '/login-ip')).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });

  it('es independiente del límite de registro', async () => {
    const { app } = setup();
    await post(app, '/register');
    await post(app, '/register');
    expect((await post(app, '/register')).status).toBe(429);
    expect((await post(app, '/login-ip')).status).toBe(200);
  });
});

describe('límite de fallos de login por correo + IP', () => {
  const failing = { email: 'ana@example.com', password: 'mal' };

  it('bloquea tras el límite de fallos, incluso con la contraseña correcta, solo para ese correo desde esa IP', async () => {
    const { app } = setup({ trustProxy: 1 });

    expect((await post(app, '/login', failing, '203.0.113.1')).status).toBe(401);
    expect((await post(app, '/login', failing, '203.0.113.1')).status).toBe(401);
    // El tercer intento, aunque sea con la contraseña correcta, ya está bloqueado.
    const blocked = await post(app, '/login', { ...failing, password: 'bien' }, '203.0.113.1');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    // Otro correo desde la misma IP, y el mismo correo desde otra IP, no se ven afectados.
    expect(
      (await post(app, '/login', { email: 'luis@example.com', password: 'mal' }, '203.0.113.1'))
        .status,
    ).toBe(401);
    expect((await post(app, '/login', failing, '203.0.113.2')).status).toBe(401);
  });

  it('un login correcto no consume cupo', async () => {
    const { app } = setup();
    const ok = { email: 'ana@example.com', password: 'bien' };

    for (let i = 0; i < 6; i += 1) {
      expect((await post(app, '/login', ok)).status).toBe(200);
    }
    expect((await post(app, '/login', failing)).status).toBe(401);
  });

  it('el correo se compara normalizado (mayúsculas y espacios)', async () => {
    const { app } = setup();
    await post(app, '/login', { email: 'ana@example.com', password: 'mal' });
    await post(app, '/login', { email: '  ANA@Example.COM ', password: 'mal' });

    const blocked = await post(app, '/login', { email: 'Ana@example.com', password: 'bien' });
    expect(blocked.status).toBe(429);
  });

  it('las peticiones sin un correo válido no usan este cupo (las frena la validación)', async () => {
    const { app } = setup();
    for (let i = 0; i < 5; i += 1) {
      expect((await post(app, '/login', { email: 'no-es-correo', password: 'mal' })).status).toBe(
        401,
      );
      expect((await post(app, '/login', { password: 'mal' })).status).toBe(401);
    }
  });
});

describe('registro de los límites alcanzados', () => {
  it('registra rate_limited con el nombre del límite y la IP, sin el correo', async () => {
    const { app, lines } = setup();
    const body = { email: 'ana@example.com', password: 'mal' };
    await post(app, '/login', body);
    await post(app, '/login', body);
    await post(app, '/login', body);

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({
      event: 'rate_limited',
      level: 'warn',
      limiter: 'login_email_ip',
      status: 429,
      method: 'POST',
      path: '/login',
    });
    expect(entry.ip).toMatch(/127\.0\.0\.1$/);
    expect(entry.emailId).toBe(emailLogId('ana@example.com'));
    expect(lines[0]).not.toContain('ana@example.com');
    expect(lines[0]).not.toContain('mal');
  });

  it('los límites por IP no registran identificador de correo', async () => {
    const { app, lines } = setup();
    await post(app, '/register');
    await post(app, '/register');
    await post(app, '/register');

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry).toMatchObject({ event: 'rate_limited', limiter: 'register_ip' });
    expect(entry).not.toHaveProperty('emailId');
  });
});

describe('límites de la verificación de correo', () => {
  it('reenvío por IP: tras el límite, 429 genérico con Retry-After', async () => {
    const { app } = setup();

    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await post(app, '/resend-ip')).status);

    expect(statuses).toEqual([202, 202, 429]);
    const limited = await post(app, '/resend-ip');
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('reenvío por correo + IP: cuenta TODAS las peticiones, también las aceptadas (202)', async () => {
    const { app } = setup({ trustProxy: 1 });
    const body = { email: 'ana@example.com' };

    expect((await post(app, '/resend', body, '203.0.113.1')).status).toBe(202);
    expect((await post(app, '/resend', body, '203.0.113.1')).status).toBe(202);
    const blocked = await post(app, '/resend', body, '203.0.113.1');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');

    // Otro correo, u otra IP, no se ven afectados: el límite es por combinación.
    expect((await post(app, '/resend', { email: 'luis@example.com' }, '203.0.113.1')).status).toBe(
      202,
    );
    expect((await post(app, '/resend', body, '203.0.113.2')).status).toBe(202);
  });

  it('el correo se compara normalizado (mayúsculas y espacios)', async () => {
    const { app } = setup();
    await post(app, '/resend', { email: 'ana@example.com' });
    await post(app, '/resend', { email: '  ANA@Example.COM ' });
    expect((await post(app, '/resend', { email: 'Ana@example.com' })).status).toBe(429);
  });

  it('las peticiones sin un correo válido no usan este cupo (las frena la validación)', async () => {
    const { app } = setup();
    for (let i = 0; i < 5; i += 1) {
      expect((await post(app, '/resend', { email: 'no-es-correo' })).status).toBe(202);
    }
  });

  it('confirmación por IP: tras el límite, 429', async () => {
    const { app } = setup();
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await post(app, '/verify-ip')).status);
    expect(statuses).toEqual([400, 400, 429]);
  });

  it('los tres límites son independientes entre sí y del de registro', async () => {
    const { app } = setup();
    await post(app, '/resend-ip');
    await post(app, '/resend-ip');
    expect((await post(app, '/resend-ip')).status).toBe(429);
    expect((await post(app, '/verify-ip')).status).toBe(400);
    expect((await post(app, '/register')).status).toBe(201);
  });

  it('registra rate_limited con el nombre del límite; el de correo + IP lleva el identificador HMAC, nunca el correo', async () => {
    const { app, lines } = setup();
    const body = { email: 'ana@example.com' };
    await post(app, '/resend', body);
    await post(app, '/resend', body);
    await post(app, '/resend', body);
    await post(app, '/resend-ip');
    await post(app, '/resend-ip');
    await post(app, '/resend-ip');
    await post(app, '/verify-ip');
    await post(app, '/verify-ip');
    await post(app, '/verify-ip');

    const entries = lines.map((line) => JSON.parse(line));
    expect(entries.map((entry) => entry.limiter)).toEqual([
      'resend_email_ip',
      'resend_ip',
      'verify_ip',
    ]);
    expect(entries[0].emailId).toBe(emailLogId('ana@example.com'));
    expect(entries[1]).not.toHaveProperty('emailId');
    expect(lines.join('\n')).not.toContain('ana@example.com');
  });
});
