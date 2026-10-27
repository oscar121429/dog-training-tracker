import { describe, expect, it } from 'vitest';
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  emailSchema,
  loginRequestSchema,
  newPasswordSchema,
  registerRequestSchema,
  authSessionResponseSchema,
  loginResponseSchema,
  registerResponseSchema,
  resendVerificationRequestSchema,
  resendVerificationResponseSchema,
  verifyEmailRequestSchema,
  verifyEmailResponseSchema,
} from './auth.js';

const validPassword = 'una-clave-larga-123';

describe('emailSchema', () => {
  it('acepta un correo válido', () => {
    expect(emailSchema.parse('ana@example.com')).toBe('ana@example.com');
  });

  it('normaliza: recorta espacios y pasa a minúsculas', () => {
    expect(emailSchema.parse('  Ana.Lopez@Example.COM  ')).toBe('ana.lopez@example.com');
  });

  it('acepta subdirecciones con +', () => {
    expect(emailSchema.parse('ana+perros@example.com')).toBe('ana+perros@example.com');
  });

  it.each(['', '   ', 'sin-arroba', 'a@', '@example.com', 'a b@example.com', 'a@@example.com'])(
    'rechaza %j',
    (value) => {
      expect(emailSchema.safeParse(value).success).toBe(false);
    },
  );

  it('rechaza valores que no son texto', () => {
    for (const value of [undefined, null, 42, {}, ['a@example.com']]) {
      expect(emailSchema.safeParse(value).success).toBe(false);
    }
  });

  it(`respeta el límite de longitud de ${EMAIL_MAX_LENGTH} caracteres`, () => {
    const domain = `${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.com`;
    const atLimit = `${'a'.repeat(EMAIL_MAX_LENGTH - domain.length - 1)}@${domain}`;
    expect(atLimit).toHaveLength(EMAIL_MAX_LENGTH);
    expect(emailSchema.safeParse(atLimit).success).toBe(true);

    const overLimit = `a${atLimit}`;
    const result = emailSchema.safeParse(overLimit);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('El correo es demasiado largo');
  });

  it('el correo normalizado coincide aunque cambien mayúsculas o espacios', () => {
    expect(emailSchema.parse(' ANA@Example.com')).toBe(emailSchema.parse('ana@example.com '));
  });
});

describe('newPasswordSchema', () => {
  it('acepta exactamente el mínimo y el máximo', () => {
    expect(newPasswordSchema.safeParse('a'.repeat(PASSWORD_MIN_LENGTH)).success).toBe(true);
    expect(newPasswordSchema.safeParse('a'.repeat(PASSWORD_MAX_LENGTH)).success).toBe(true);
  });

  it('rechaza una menos del mínimo y una más del máximo', () => {
    const short = newPasswordSchema.safeParse('a'.repeat(PASSWORD_MIN_LENGTH - 1));
    const long = newPasswordSchema.safeParse('a'.repeat(PASSWORD_MAX_LENGTH + 1));
    expect(short.success).toBe(false);
    expect(short.error?.issues[0]?.message).toContain(String(PASSWORD_MIN_LENGTH));
    expect(long.success).toBe(false);
    expect(long.error?.issues[0]?.message).toContain(String(PASSWORD_MAX_LENGTH));
  });

  it('rechaza una contraseña vacía o que no es texto', () => {
    for (const value of ['', undefined, null, 123456789012, ['a'.repeat(12)]]) {
      expect(newPasswordSchema.safeParse(value).success).toBe(false);
    }
  });

  it('no transforma la contraseña: conserva espacios, mayúsculas y forma Unicode', () => {
    const spaced = '  Mayúsculas Y ESPACIOS  ';
    expect(newPasswordSchema.parse(spaced)).toBe(spaced);
    const decomposed = 'café-café-café';
    expect(newPasswordSchema.parse(decomposed)).toBe(decomposed);
  });

  it('cuenta caracteres Unicode, no unidades UTF-16', () => {
    // 12 emojis = 24 unidades UTF-16 pero 12 caracteres: válido.
    expect(newPasswordSchema.safeParse('🐶'.repeat(12)).success).toBe(true);
    // 11 emojis = 22 unidades UTF-16 pero 11 caracteres: demasiado corta.
    expect(newPasswordSchema.safeParse('🐶'.repeat(11)).success).toBe(false);
    // 128 emojis caben; 129 no.
    expect(newPasswordSchema.safeParse('🐶'.repeat(128)).success).toBe(true);
    expect(newPasswordSchema.safeParse('🐶'.repeat(129)).success).toBe(false);
  });

  it('no impone reglas de composición', () => {
    expect(newPasswordSchema.safeParse('aaaaaaaaaaaa').success).toBe(true);
    expect(newPasswordSchema.safeParse('111111111111').success).toBe(true);
  });
});

describe('registerRequestSchema', () => {
  it('acepta una petición válida y normaliza el correo', () => {
    const result = registerRequestSchema.parse({
      email: '  Ana@Example.com ',
      password: validPassword,
    });
    expect(result).toEqual({ email: 'ana@example.com', password: validPassword });
  });

  it('rechaza campos que faltan', () => {
    expect(registerRequestSchema.safeParse({ email: 'ana@example.com' }).success).toBe(false);
    expect(registerRequestSchema.safeParse({ password: validPassword }).success).toBe(false);
    expect(registerRequestSchema.safeParse({}).success).toBe(false);
  });

  it('rechaza cuerpos que no son objetos', () => {
    for (const value of [undefined, null, 'texto', 42, []]) {
      expect(registerRequestSchema.safeParse(value).success).toBe(false);
    }
  });

  it('rechaza campos desconocidos como userId o isAdmin', () => {
    const result = registerRequestSchema.safeParse({
      email: 'ana@example.com',
      password: validPassword,
      userId: '00000000-0000-0000-0000-000000000000',
      isAdmin: true,
    });
    expect(result.success).toBe(false);
  });

  it('indica en qué campo está cada error sin incluir los valores enviados', () => {
    const result = registerRequestSchema.safeParse({ email: 'mal', password: 'corta' });
    expect(result.success).toBe(false);
    const paths = result.error?.issues.map((issue) => issue.path.join('.')).sort();
    expect(paths).toEqual(['email', 'password']);
    const messages = JSON.stringify(result.error?.issues.map((issue) => issue.message));
    expect(messages).not.toContain('corta');
  });
});

describe('loginRequestSchema', () => {
  it('acepta credenciales válidas y normaliza el correo', () => {
    expect(loginRequestSchema.parse({ email: ' ANA@example.com', password: 'x' })).toEqual({
      email: 'ana@example.com',
      password: 'x',
    });
  });

  it('no exige el mínimo de 12 caracteres, pero sí que no esté vacía', () => {
    expect(
      loginRequestSchema.safeParse({ email: 'ana@example.com', password: 'corta' }).success,
    ).toBe(true);
    expect(loginRequestSchema.safeParse({ email: 'ana@example.com', password: '' }).success).toBe(
      false,
    );
  });

  it('respeta el máximo y no recorta la contraseña', () => {
    const tooLong = 'a'.repeat(PASSWORD_MAX_LENGTH + 1);
    expect(
      loginRequestSchema.safeParse({ email: 'ana@example.com', password: tooLong }).success,
    ).toBe(false);
    const spaced = '  con espacios  ';
    expect(loginRequestSchema.parse({ email: 'ana@example.com', password: spaced }).password).toBe(
      spaced,
    );
  });

  it('rechaza correo inválido y campos desconocidos', () => {
    expect(loginRequestSchema.safeParse({ email: 'mal', password: 'x' }).success).toBe(false);
    expect(
      loginRequestSchema.safeParse({ email: 'ana@example.com', password: 'x', userId: '1' })
        .success,
    ).toBe(false);
  });
});

const publicUser = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'ana@example.com' };

describe('authSessionResponseSchema (login y sesión actual)', () => {
  it('acepta usuario y token CSRF; loginResponseSchema es el mismo esquema', () => {
    const body = { user: publicUser, csrfToken: 'token' };
    expect(authSessionResponseSchema.parse(body)).toEqual(body);
    expect(loginResponseSchema.parse(body)).toEqual(body);
  });

  it('rechaza campos que no deben salir de la API (identificador de sesión, hashes)', () => {
    for (const extra of [
      { sessionId: 'x' },
      { passwordHash: 'x' },
      { password_hash: 'x' },
      { idHash: 'x' },
    ]) {
      expect(
        authSessionResponseSchema.safeParse({ user: publicUser, csrfToken: 'token', ...extra })
          .success,
      ).toBe(false);
      expect(
        authSessionResponseSchema.safeParse({
          user: { ...publicUser, ...extra },
          csrfToken: 'token',
        }).success,
      ).toBe(false);
    }
  });

  it('rechaza un id que no es UUID y un token vacío o ausente', () => {
    expect(
      authSessionResponseSchema.safeParse({
        user: { ...publicUser, id: 'user-1' },
        csrfToken: 'token',
      }).success,
    ).toBe(false);
    expect(authSessionResponseSchema.safeParse({ user: publicUser, csrfToken: '' }).success).toBe(
      false,
    );
    expect(authSessionResponseSchema.safeParse({ user: publicUser }).success).toBe(false);
  });
});

describe('registerResponseSchema (el registro no crea sesión)', () => {
  it('acepta usuario y emailSent', () => {
    for (const emailSent of [true, false]) {
      expect(registerResponseSchema.parse({ user: publicUser, emailSent })).toEqual({
        user: publicUser,
        emailSent,
      });
    }
  });

  it('no admite token CSRF, identificadores de sesión, tokens de verificación ni hashes', () => {
    for (const extra of [
      { csrfToken: 'x' },
      { sessionId: 'x' },
      { verificationToken: 'x' },
      { token: 'x' },
      { passwordHash: 'x' },
    ]) {
      expect(
        registerResponseSchema.safeParse({ user: publicUser, emailSent: true, ...extra }).success,
      ).toBe(false);
    }
  });

  it('exige emailSent booleano', () => {
    expect(registerResponseSchema.safeParse({ user: publicUser }).success).toBe(false);
    expect(registerResponseSchema.safeParse({ user: publicUser, emailSent: 'si' }).success).toBe(
      false,
    );
  });
});

describe('verifyEmailRequestSchema', () => {
  it('acepta un token de texto', () => {
    expect(verifyEmailRequestSchema.parse({ token: 'A'.repeat(43) })).toEqual({
      token: 'A'.repeat(43),
    });
  });

  it('no recorta ni transforma el token', () => {
    expect(verifyEmailRequestSchema.parse({ token: ' abc ' }).token).toBe(' abc ');
  });

  it('rechaza token ausente, vacío, que no es texto, enorme o campos desconocidos', () => {
    for (const body of [
      {},
      { token: '' },
      { token: 123 },
      { token: null },
      { token: 'a'.repeat(201) },
      { token: 'abc', userId: 'x' },
    ]) {
      expect(verifyEmailRequestSchema.safeParse(body).success).toBe(false);
    }
  });

  it('el mensaje de error no incluye el valor enviado', () => {
    const result = verifyEmailRequestSchema.safeParse({ token: 'a'.repeat(300) });
    expect(JSON.stringify(result.error?.issues)).not.toContain('a'.repeat(50));
  });
});

describe('resendVerificationRequestSchema', () => {
  it('normaliza el correo como el registro y el login', () => {
    expect(resendVerificationRequestSchema.parse({ email: '  ANA@Example.COM ' })).toEqual({
      email: 'ana@example.com',
    });
  });

  it('rechaza correo inválido, ausente o campos desconocidos', () => {
    for (const body of [{}, { email: 'mal' }, { email: '' }, { email: 'a@example.com', x: 1 }]) {
      expect(resendVerificationRequestSchema.safeParse(body).success).toBe(false);
    }
  });
});

describe('respuestas de la verificación', () => {
  it('verifyEmailResponseSchema solo admite { verified: true }', () => {
    expect(verifyEmailResponseSchema.parse({ verified: true })).toEqual({ verified: true });
    expect(verifyEmailResponseSchema.safeParse({ verified: false }).success).toBe(false);
    expect(verifyEmailResponseSchema.safeParse({ verified: true, userId: 'x' }).success).toBe(
      false,
    );
  });

  it('resendVerificationResponseSchema solo admite { status: "accepted" } (igual exista o no la cuenta)', () => {
    expect(resendVerificationResponseSchema.parse({ status: 'accepted' })).toEqual({
      status: 'accepted',
    });
    expect(resendVerificationResponseSchema.safeParse({ status: 'sent' }).success).toBe(false);
    expect(
      resendVerificationResponseSchema.safeParse({ status: 'accepted', exists: true }).success,
    ).toBe(false);
  });
});
