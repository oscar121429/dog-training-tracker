import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildHttpConfig } from '../config/http.js';
import { SESSION_ABSOLUTE_LIFETIME_SECONDS } from '../auth/sessionPolicy.js';
import { generateSessionId } from '../auth/sessionTokens.js';
import { getSetCookies } from '../testing/setCookie.js';
import { setSessionCookie } from './sessionCookie.js';

const dev = buildHttpConfig({ APP_ORIGIN: 'http://localhost:5173' }).sessionCookie;
const prod = buildHttpConfig({ APP_ORIGIN: 'https://app.example.com' }).sessionCookie;

const appWith = (
  cookie: typeof dev,
  session: { sessionId: string; expiresAt: Date },
  now?: Date,
) => {
  const app = express();
  app.get('/', (_req, res) => {
    setSessionCookie(res, cookie, session, now);
    res.json({ ok: true });
  });
  return app;
};

const inDays = (days: number): Date => new Date(Date.now() + days * 24 * 3600 * 1000);

describe('setSessionCookie', () => {
  it('desarrollo: dogapp_sid, HttpOnly, SameSite=Lax, Path=/, sin Secure ni Domain', async () => {
    const sessionId = generateSessionId();
    const response = await request(appWith(dev, { sessionId, expiresAt: inDays(30) })).get('/');

    const [cookie, ...others] = getSetCookies(response.headers);
    expect(others).toEqual([]);
    expect(cookie?.name).toBe('dogapp_sid');
    expect(cookie?.value).toBe(sessionId);
    expect(cookie?.attributes).toMatchObject({ httponly: true, samesite: 'Lax', path: '/' });
    expect(cookie?.attributes).not.toHaveProperty('secure');
    expect(cookie?.attributes).not.toHaveProperty('domain');
  });

  it('producción: __Host-dogapp_sid con Secure, Path=/ y sin Domain (requisitos de __Host-)', async () => {
    const sessionId = generateSessionId();
    const response = await request(appWith(prod, { sessionId, expiresAt: inDays(30) })).get('/');

    const cookie = getSetCookies(response.headers)[0];
    expect(cookie?.name).toBe('__Host-dogapp_sid');
    expect(cookie?.attributes).toMatchObject({
      httponly: true,
      secure: true,
      samesite: 'Lax',
      path: '/',
    });
    expect(cookie?.attributes).not.toHaveProperty('domain');
  });

  it('es persistente: Max-Age es el tiempo restante hasta expiresAt y hay Expires', async () => {
    const now = new Date('2030-06-15T12:00:00.000Z');
    const expiresAt = new Date('2030-06-20T12:00:00.000Z'); // 5 días
    const response = await request(
      appWith(dev, { sessionId: generateSessionId(), expiresAt }, now),
    ).get('/');

    const cookie = getSetCookies(response.headers)[0];
    expect(cookie?.attributes['max-age']).toBe(String(5 * 24 * 3600));
    expect(cookie?.attributes).toHaveProperty('expires');
  });

  it('con una sesión recién creada, Max-Age es de 30 días (2592000 s)', async () => {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_ABSOLUTE_LIFETIME_SECONDS * 1000);
    const response = await request(
      appWith(dev, { sessionId: generateSessionId(), expiresAt }, now),
    ).get('/');
    expect(getSetCookies(response.headers)[0]?.attributes['max-age']).toBe('2592000');
  });

  it('nunca supera los 30 días, aunque expiresAt esté más lejos (la cookie no prolonga la sesión)', async () => {
    const response = await request(
      appWith(dev, { sessionId: generateSessionId(), expiresAt: inDays(400) }),
    ).get('/');
    expect(Number(getSetCookies(response.headers)[0]?.attributes['max-age'])).toBeLessThanOrEqual(
      SESSION_ABSOLUTE_LIFETIME_SECONDS,
    );
  });

  it('no emite cookie para una sesión ya caducada (Max-Age <= 0 sería un borrado)', async () => {
    const response = await request(
      appWith(dev, { sessionId: generateSessionId(), expiresAt: inDays(-1) }),
    ).get('/');
    expect(response.status).toBe(500);
    expect(getSetCookies(response.headers)).toEqual([]);
  });

  it.each([
    '',
    'corto',
    'A'.repeat(44),
    `${'A'.repeat(42)}B`,
    'A; Domain=evil.com; Path=/xxxxxxxxxx',
  ])('no escribe un valor que no sea un identificador de sesión válido: %j', async (sessionId) => {
    const response = await request(appWith(dev, { sessionId, expiresAt: inDays(30) })).get('/');
    expect(response.status).toBe(500);
    expect(getSetCookies(response.headers)).toEqual([]);
  });
});
