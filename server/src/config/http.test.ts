import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME_DEV, SESSION_COOKIE_NAME_SECURE, buildHttpConfig } from './http.js';

describe('buildHttpConfig', () => {
  it('en desarrollo (http): cookie dogapp_sid, sin Secure y sin prefijo __Host-', () => {
    expect(buildHttpConfig({ APP_ORIGIN: 'http://localhost:5173' })).toEqual({
      appOrigin: 'http://localhost:5173',
      trustProxy: false,
      registrationOpen: false,
      sessionCookie: { name: 'dogapp_sid', secure: false },
    });
  });

  it('con una web https: cookie __Host-dogapp_sid y Secure', () => {
    expect(buildHttpConfig({ APP_ORIGIN: 'https://app.example.com' })).toEqual({
      appOrigin: 'https://app.example.com',
      trustProxy: false,
      registrationOpen: false,
      sessionCookie: { name: '__Host-dogapp_sid', secure: true },
    });
  });

  it('el prefijo __Host- solo se usa junto con Secure (el navegador lo exige)', () => {
    for (const origin of ['http://localhost:5173', 'https://app.example.com']) {
      const { sessionCookie } = buildHttpConfig({ APP_ORIGIN: origin });
      expect(sessionCookie.name.startsWith('__Host-')).toBe(sessionCookie.secure);
    }
  });

  it('trustProxy es false por defecto y admite un número de saltos', () => {
    expect(buildHttpConfig({ APP_ORIGIN: 'http://localhost:5173' }).trustProxy).toBe(false);
    expect(
      buildHttpConfig({ APP_ORIGIN: 'http://localhost:5173', TRUST_PROXY: false }).trustProxy,
    ).toBe(false);
    expect(
      buildHttpConfig({ APP_ORIGIN: 'http://localhost:5173', TRUST_PROXY: 2 }).trustProxy,
    ).toBe(2);
  });

  it('registrationOpen es false por defecto y solo true si se indica expresamente', () => {
    const origin = 'http://localhost:5173';
    expect(buildHttpConfig({ APP_ORIGIN: origin }).registrationOpen).toBe(false);
    expect(buildHttpConfig({ APP_ORIGIN: origin, REGISTRATION_OPEN: false }).registrationOpen).toBe(
      false,
    );
    expect(buildHttpConfig({ APP_ORIGIN: origin, REGISTRATION_OPEN: true }).registrationOpen).toBe(
      true,
    );
  });

  it('exporta los nombres acordados', () => {
    expect(SESSION_COOKIE_NAME_DEV).toBe('dogapp_sid');
    expect(SESSION_COOKIE_NAME_SECURE).toBe('__Host-dogapp_sid');
  });
});
