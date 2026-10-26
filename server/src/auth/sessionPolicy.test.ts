import { describe, expect, it } from 'vitest';
import {
  SESSION_ABSOLUTE_LIFETIME_DAYS,
  SESSION_ABSOLUTE_LIFETIME_MS,
  SESSION_ABSOLUTE_LIFETIME_SECONDS,
  SESSION_ACTIVITY_UPDATE_INTERVAL_MINUTES,
  SESSION_ACTIVITY_UPDATE_INTERVAL_MS,
  SESSION_ACTIVITY_UPDATE_INTERVAL_SECONDS,
  SESSION_IDLE_TIMEOUT_DAYS,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_IDLE_TIMEOUT_SECONDS,
  computeExpiresAt,
  isSessionActive,
  shouldTouchSession,
} from './sessionPolicy.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const now = new Date('2030-06-15T12:00:00.000Z');
const at = (offsetMs: number): Date => new Date(now.getTime() + offsetMs);

describe('constantes de la política de sesión', () => {
  it('son 30 días de caducidad absoluta, 7 de inactividad y 5 minutos de actualización', () => {
    expect(SESSION_ABSOLUTE_LIFETIME_DAYS).toBe(30);
    expect(SESSION_IDLE_TIMEOUT_DAYS).toBe(7);
    expect(SESSION_ACTIVITY_UPDATE_INTERVAL_MINUTES).toBe(5);
  });

  it('las derivadas en milisegundos y segundos son coherentes', () => {
    expect(SESSION_ABSOLUTE_LIFETIME_MS).toBe(30 * DAY_MS);
    expect(SESSION_IDLE_TIMEOUT_MS).toBe(7 * DAY_MS);
    expect(SESSION_ACTIVITY_UPDATE_INTERVAL_MS).toBe(5 * MINUTE_MS);
    expect(SESSION_ABSOLUTE_LIFETIME_SECONDS).toBe(2_592_000);
    expect(SESSION_IDLE_TIMEOUT_SECONDS).toBe(604_800);
    expect(SESSION_ACTIVITY_UPDATE_INTERVAL_SECONDS).toBe(300);
  });

  it('el intervalo de actividad es menor que la inactividad, y esta menor que la caducidad absoluta', () => {
    expect(SESSION_ACTIVITY_UPDATE_INTERVAL_MS).toBeLessThan(SESSION_IDLE_TIMEOUT_MS);
    expect(SESSION_IDLE_TIMEOUT_MS).toBeLessThan(SESSION_ABSOLUTE_LIFETIME_MS);
  });
});

describe('computeExpiresAt', () => {
  it('suma exactamente 30 días a la creación', () => {
    expect(computeExpiresAt(now).getTime() - now.getTime()).toBe(30 * DAY_MS);
    expect(computeExpiresAt(now).toISOString()).toBe('2030-07-15T12:00:00.000Z');
  });

  it('no modifica la fecha recibida', () => {
    const created = new Date(now);
    computeExpiresAt(created);
    expect(created.getTime()).toBe(now.getTime());
  });
});

describe('isSessionActive', () => {
  const session = (expiresInMs: number, lastActivityAgoMs: number) => ({
    expiresAt: at(expiresInMs),
    lastActivityAt: at(-lastActivityAgoMs),
  });

  it('es válida con actividad reciente y lejos de la caducidad', () => {
    expect(isSessionActive(session(29 * DAY_MS, MINUTE_MS), now)).toBe(true);
  });

  it('deja de ser válida justo al llegar a la caducidad absoluta (desigualdad estricta)', () => {
    expect(isSessionActive(session(1, 0), now)).toBe(true);
    expect(isSessionActive(session(0, 0), now)).toBe(false);
    expect(isSessionActive(session(-1, 0), now)).toBe(false);
  });

  it('deja de ser válida justo a los 7 días de inactividad (desigualdad estricta)', () => {
    expect(isSessionActive(session(20 * DAY_MS, 7 * DAY_MS - 1), now)).toBe(true);
    expect(isSessionActive(session(20 * DAY_MS, 7 * DAY_MS), now)).toBe(false);
    expect(isSessionActive(session(20 * DAY_MS, 7 * DAY_MS + 1), now)).toBe(false);
  });

  it('la inactividad no puede prolongar la caducidad absoluta', () => {
    // Actividad de hace un segundo, pero la sesión ya pasó de los 30 días.
    expect(isSessionActive(session(-1000, 1000), now)).toBe(false);
  });

  it('la caducidad absoluta no rescata una sesión inactiva', () => {
    expect(isSessionActive(session(20 * DAY_MS, 8 * DAY_MS), now)).toBe(false);
  });

  it('una sesión recién creada, con la caducidad calculada, es válida y deja de serlo a los 30 días', () => {
    const created = { expiresAt: computeExpiresAt(now), lastActivityAt: now };
    expect(isSessionActive(created, now)).toBe(true);
    // Con actividad continua hasta el último instante sigue valiendo hasta la caducidad absoluta...
    const lastDay = at(30 * DAY_MS - 1);
    expect(isSessionActive({ ...created, lastActivityAt: lastDay }, lastDay)).toBe(true);
    // ...y a los 30 días exactos ya no, aunque la actividad sea de ese mismo instante.
    const day30 = at(30 * DAY_MS);
    expect(isSessionActive({ ...created, lastActivityAt: day30 }, day30)).toBe(false);
  });
});

describe('shouldTouchSession', () => {
  it('no actualiza si la última actividad es reciente', () => {
    expect(shouldTouchSession(now, now)).toBe(false);
    expect(shouldTouchSession(at(-MINUTE_MS), now)).toBe(false);
    expect(shouldTouchSession(at(-4 * MINUTE_MS), now)).toBe(false);
  });

  it('actualiza solo cuando se supera el intervalo de 5 minutos (desigualdad estricta)', () => {
    expect(shouldTouchSession(at(-5 * MINUTE_MS), now)).toBe(false);
    expect(shouldTouchSession(at(-5 * MINUTE_MS - 1), now)).toBe(true);
    expect(shouldTouchSession(at(-2 * DAY_MS), now)).toBe(true);
  });

  it('no actualiza si la última actividad está en el futuro (desfase de reloj)', () => {
    expect(shouldTouchSession(at(MINUTE_MS), now)).toBe(false);
  });
});
