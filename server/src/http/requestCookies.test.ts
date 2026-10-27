import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { generateSessionId } from '../auth/sessionTokens.js';
import { buildHttpConfig } from '../config/http.js';
import { getSetCookies } from '../testing/setCookie.js';
import { readSessionCookie } from './requestCookies.js';
import { clearSessionCookie } from './sessionCookie.js';

const NAME = 'dogapp_sid';
const SECURE_NAME = '__Host-dogapp_sid';
const id = generateSessionId();
const otherId = generateSessionId();

describe('readSessionCookie', () => {
  it('devuelve el identificador cuando hay exactamente una cookie válida', () => {
    expect(readSessionCookie(`${NAME}=${id}`, NAME)).toEqual({ kind: 'present', sessionId: id });
  });

  it('la encuentra entre otras cookies, con los separadores habituales', () => {
    expect(readSessionCookie(`tema=oscuro; ${NAME}=${id}; otra=1`, NAME)).toEqual({
      kind: 'present',
      sessionId: id,
    });
    expect(readSessionCookie(`a=1;${NAME}=${id};b=2`, NAME)).toEqual({
      kind: 'present',
      sessionId: id,
    });
    expect(readSessionCookie(`a=1;\t${NAME}=${id}`, NAME)).toEqual({
      kind: 'present',
      sessionId: id,
    });
  });

  it('sin cabecera, vacía o sin la cookie: absent', () => {
    expect(readSessionCookie(undefined, NAME)).toEqual({ kind: 'absent' });
    expect(readSessionCookie('', NAME)).toEqual({ kind: 'absent' });
    expect(readSessionCookie('tema=oscuro; idioma=es', NAME)).toEqual({ kind: 'absent' });
    expect(readSessionCookie('basura-sin-igual', NAME)).toEqual({ kind: 'absent' });
  });

  it('ignora cookies con nombre parecido pero no idéntico', () => {
    for (const name of [
      `x${NAME}`,
      `${NAME}2`,
      `${NAME}_`,
      NAME.toUpperCase(),
      `${NAME} `,
      `Dogapp_sid`,
    ]) {
      expect(readSessionCookie(`${name}=${id}`, NAME)).toEqual({ kind: 'absent' });
    }
  });

  it('ignora la cookie con el nombre del otro entorno', () => {
    // En desarrollo no se lee la cookie de producción...
    expect(readSessionCookie(`${SECURE_NAME}=${id}`, NAME)).toEqual({ kind: 'absent' });
    // ...ni en producción la de desarrollo.
    expect(readSessionCookie(`${NAME}=${id}`, SECURE_NAME)).toEqual({ kind: 'absent' });
    expect(readSessionCookie(`${SECURE_NAME}=${id}`, SECURE_NAME)).toEqual({
      kind: 'present',
      sessionId: id,
    });
  });

  it('con el nombre del otro entorno presente y el correcto también, usa solo el correcto', () => {
    expect(readSessionCookie(`${SECURE_NAME}=${otherId}; ${NAME}=${id}`, NAME)).toEqual({
      kind: 'present',
      sessionId: id,
    });
  });

  it('dos cookies con el mismo nombre: invalid, aunque el valor sea idéntico o ambos válidos', () => {
    expect(readSessionCookie(`${NAME}=${id}; ${NAME}=${otherId}`, NAME)).toEqual({
      kind: 'invalid',
    });
    expect(readSessionCookie(`${NAME}=${id}; ${NAME}=${id}`, NAME)).toEqual({ kind: 'invalid' });
    expect(readSessionCookie(`${NAME}=${id}; x=1; ${NAME}=${otherId}`, NAME)).toEqual({
      kind: 'invalid',
    });
  });

  it('un duplicado inválido junto a uno válido también es invalid (no se elige ninguno)', () => {
    expect(readSessionCookie(`${NAME}=basura; ${NAME}=${id}`, NAME)).toEqual({ kind: 'invalid' });
    expect(readSessionCookie(`${NAME}=${id}; ${NAME}=`, NAME)).toEqual({ kind: 'invalid' });
  });

  it.each([
    ['vacío', ''],
    ['demasiado corto', 'A'.repeat(42)],
    ['demasiado largo', 'A'.repeat(44)],
    ['con comillas', `"${id}"`],
    ['con codificación porcentual', `${id.slice(0, 40)}%41%41%41`],
    ['con relleno =', `${'A'.repeat(42)}=`],
    ['con espacio dentro', `${id.slice(0, 20)} ${id.slice(21)}`],
    ['con espacio al final', `${id} `],
    ['carácter base64 estándar +', `${'A'.repeat(42)}+`],
    ['carácter base64 estándar /', `${'A'.repeat(42)}/`],
    ['no canónico (bits sobrantes)', `${'A'.repeat(42)}B`],
    ['con carácter Unicode', `${'A'.repeat(42)}ñ`],
    ['con punto y coma incrustado', `${id.slice(0, 20)}\\;${id.slice(22)}`],
    ['texto cualquiera', 'esto-no-es-un-identificador'],
  ])('valor %s: invalid', (_name, value) => {
    expect(readSessionCookie(`${NAME}=${value}`, NAME)).toEqual({ kind: 'invalid' });
  });

  it('el valor se toma tal cual tras el primer "=" (no se interpretan más signos igual)', () => {
    expect(readSessionCookie(`${NAME}=${id}=resto`, NAME)).toEqual({ kind: 'invalid' });
  });

  it('una cabecera enorme con muchas cookies ajenas sigue funcionando', () => {
    const others = Array.from({ length: 200 }, (_, i) => `otra${i}=${'x'.repeat(20)}`).join('; ');
    expect(readSessionCookie(`${others}; ${NAME}=${id}`, NAME)).toEqual({
      kind: 'present',
      sessionId: id,
    });
  });
});

describe('readSessionCookie con peticiones HTTP reales', () => {
  const app = express();
  app.get('/', (req, res) => {
    res.json(readSessionCookie(req.headers.cookie, NAME));
  });

  it('lee una cookie enviada por el cliente', async () => {
    const response = await request(app).get('/').set('Cookie', `${NAME}=${id}`);
    expect(response.body).toEqual({ kind: 'present', sessionId: id });
  });

  it('dos cabeceras Cookie se unen y las duplicadas se detectan', async () => {
    const response = await request(app)
      .get('/')
      .set('Cookie', [`${NAME}=${id}`, `${NAME}=${otherId}`]);
    expect(response.body).toEqual({ kind: 'invalid' });
  });
});

describe('clearSessionCookie', () => {
  const appFor = (origin: string) => {
    const cookie = buildHttpConfig({ APP_ORIGIN: origin }).sessionCookie;
    const app = express();
    app.get('/', (_req, res) => {
      clearSessionCookie(res, cookie);
      res.status(204).end();
    });
    return app;
  };

  it('desarrollo: dogapp_sid vacía, caducada, con Path=/, HttpOnly y SameSite=Lax; sin Secure', async () => {
    const response = await request(appFor('http://localhost:5173')).get('/');

    const [cookie, ...others] = getSetCookies(response.headers);
    expect(others).toEqual([]);
    expect(cookie?.name).toBe('dogapp_sid');
    expect(cookie?.value).toBe('');
    expect(cookie?.attributes).toMatchObject({ httponly: true, samesite: 'Lax', path: '/' });
    expect(cookie?.attributes).not.toHaveProperty('secure');
    expect(cookie?.attributes).not.toHaveProperty('domain');
    expect(new Date(String(cookie?.attributes.expires)).getTime()).toBeLessThan(Date.now());
  });

  it('producción: __Host-dogapp_sid con los mismos atributos que al crearla, incluido Secure', async () => {
    const response = await request(appFor('https://app.example.com')).get('/');

    const cookie = getSetCookies(response.headers)[0];
    expect(cookie?.name).toBe('__Host-dogapp_sid');
    expect(cookie?.value).toBe('');
    expect(cookie?.attributes).toMatchObject({
      httponly: true,
      secure: true,
      samesite: 'Lax',
      path: '/',
    });
    expect(cookie?.attributes).not.toHaveProperty('domain');
    expect(new Date(String(cookie?.attributes.expires)).getTime()).toBeLessThan(Date.now());
  });
});
