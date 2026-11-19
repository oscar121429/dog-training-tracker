import { describe, expect, it } from 'vitest';
import { DEFAULT_DEV_APP_ORIGIN, LOG_HASH_KEY_MIN_LENGTH, loadEnv } from './env.js';

const base = { DATABASE_URL: 'postgresql://usuario:clave@localhost:5432/base_de_pruebas' };
const emailVars = {
  RESEND_API_KEY: 'r'.repeat(24),
  EMAIL_FROM: 'Evolución Canina <hola@example.com>',
};

describe('loadEnv: APP_ORIGIN', () => {
  it('usa http://localhost:5173 por defecto fuera de producción', () => {
    expect(loadEnv({ ...base }).APP_ORIGIN).toBe(DEFAULT_DEV_APP_ORIGIN);
    expect(loadEnv({ ...base, NODE_ENV: 'development' }).APP_ORIGIN).toBe('http://localhost:5173');
    expect(loadEnv({ ...base, NODE_ENV: 'test' }).APP_ORIGIN).toBe('http://localhost:5173');
  });

  it('acepta un origen exacto http o https, con o sin puerto', () => {
    for (const origin of [
      'http://localhost:5173',
      'http://127.0.0.1:3000',
      'https://app.example.com',
      'https://app.example.com:8443',
    ]) {
      expect(loadEnv({ ...base, APP_ORIGIN: origin }).APP_ORIGIN).toBe(origin);
    }
  });

  it.each([
    ['con barra final', 'https://app.example.com/'],
    ['con ruta', 'https://app.example.com/app'],
    ['con consulta', 'https://app.example.com?x=1'],
    ['con credenciales', 'https://usuario:clave@app.example.com'],
    ['con mayúsculas en el host', 'https://App.Example.com'],
    ['con esquema en mayúsculas', 'HTTPS://app.example.com'],
    ['con puerto por defecto explícito', 'https://app.example.com:443'],
    ['de otro esquema', 'ftp://app.example.com'],
    ['sin esquema', 'app.example.com'],
    ['que no es una URL', 'esto no es una URL'],
  ])('rechaza un origen %s', (_name, origin) => {
    expect(() => loadEnv({ ...base, APP_ORIGIN: origin })).toThrow(/APP_ORIGIN/);
  });

  it('es obligatoria en producción', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      /APP_ORIGIN: es obligatoria en producción/,
    );
  });

  it('en producción exige https', () => {
    expect(() =>
      loadEnv({ ...base, NODE_ENV: 'production', APP_ORIGIN: 'http://app.example.com' }),
    ).toThrow(/APP_ORIGIN: debe usar https en producción/);
    expect(
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        APP_ORIGIN: 'https://app.example.com',
        LOG_HASH_KEY: 'k'.repeat(32),
        ...emailVars,
      }).APP_ORIGIN,
    ).toBe('https://app.example.com');
  });

  it('una cadena vacía no se acepta como valor', () => {
    expect(() => loadEnv({ ...base, APP_ORIGIN: '' })).toThrow(/APP_ORIGIN/);
  });

  it('los mensajes de error nombran la variable pero nunca muestran su valor', () => {
    const secretLooking = 'https://usuario:clave-secreta-123@host-privado.interno/ruta';
    let message = '';
    try {
      loadEnv({ ...base, APP_ORIGIN: secretLooking });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('APP_ORIGIN');
    expect(message).not.toContain('clave-secreta-123');
    expect(message).not.toContain('host-privado.interno');
  });

  it('mantiene el resto de variables y sus valores por defecto', () => {
    expect(loadEnv({ ...base })).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: base.DATABASE_URL,
    });
  });
});

describe('loadEnv: REGISTRATION_OPEN', () => {
  it('con la variable ausente el registro está cerrado (también en producción)', () => {
    expect(loadEnv({ ...base }).REGISTRATION_OPEN).toBe(false);
  });

  it('"false" lo mantiene cerrado y "true" lo abre', () => {
    expect(loadEnv({ ...base, REGISTRATION_OPEN: 'false' }).REGISTRATION_OPEN).toBe(false);
    expect(loadEnv({ ...base, REGISTRATION_OPEN: 'true' }).REGISTRATION_OPEN).toBe(true);
  });

  it.each(['TRUE', 'True', '1', '0', 'yes', 'si', '', ' true', 'true '])(
    'rechaza %j: solo se admite "true" o "false" (no se abre por accidente)',
    (value) => {
      expect(() => loadEnv({ ...base, REGISTRATION_OPEN: value })).toThrow(/REGISTRATION_OPEN/);
    },
  );

  it('el mensaje de error nombra la variable pero no repite el valor', () => {
    let message = '';
    try {
      loadEnv({ ...base, REGISTRATION_OPEN: 'valor-raro-xyz' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/REGISTRATION_OPEN/);
    expect(message).not.toContain('valor-raro-xyz');
  });
});

describe('loadEnv: TRUST_PROXY', () => {
  it('es false por defecto, también si se indica "false"', () => {
    expect(loadEnv({ ...base }).TRUST_PROXY).toBe(false);
    expect(loadEnv({ ...base, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(false);
  });

  it('admite un número de saltos de proxy de 1 a 10', () => {
    for (let hops = 1; hops <= 10; hops += 1) {
      expect(loadEnv({ ...base, TRUST_PROXY: String(hops) }).TRUST_PROXY).toBe(hops);
    }
  });

  it.each([
    'true',
    'TRUE',
    'True',
    '0',
    '11',
    '100',
    '-1',
    '1.5',
    '01',
    ' 1',
    '1 ',
    '',
    'si',
    'loopback',
    '1,2',
  ])('rechaza %j (solo "false" o un número de saltos entre 1 y 10)', (value) => {
    expect(() => loadEnv({ ...base, TRUST_PROXY: value })).toThrow(/TRUST_PROXY/);
  });

  it('el mensaje de error nombra la variable pero no repite el valor', () => {
    let message = '';
    try {
      loadEnv({ ...base, TRUST_PROXY: 'valor-raro-xyz' });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('TRUST_PROXY');
    expect(message).not.toContain('valor-raro-xyz');
  });
});

describe('loadEnv: LOG_HASH_KEY', () => {
  const key = 'k'.repeat(LOG_HASH_KEY_MIN_LENGTH);

  it('acepta una clave de al menos 32 caracteres y la conserva', () => {
    expect(loadEnv({ ...base, LOG_HASH_KEY: key }).LOG_HASH_KEY).toBe(key);
    const long = 'a'.repeat(100);
    expect(loadEnv({ ...base, LOG_HASH_KEY: long }).LOG_HASH_KEY).toBe(long);
  });

  it('fuera de producción, sin clave genera una efímera de 64 caracteres hexadecimales, distinta cada vez', () => {
    const first = loadEnv({ ...base }).LOG_HASH_KEY;
    const second = loadEnv({ ...base, NODE_ENV: 'test' }).LOG_HASH_KEY;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(second);
  });

  it('rechaza una clave demasiado corta, también la vacía', () => {
    expect(() => loadEnv({ ...base, LOG_HASH_KEY: 'k'.repeat(31) })).toThrow(/LOG_HASH_KEY/);
    expect(() => loadEnv({ ...base, LOG_HASH_KEY: '' })).toThrow(/LOG_HASH_KEY/);
  });

  it('es obligatoria en producción', () => {
    const production = {
      ...base,
      ...emailVars,
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.example.com',
    };
    expect(() => loadEnv(production)).toThrow(/LOG_HASH_KEY: es obligatoria en producción/);
    expect(loadEnv({ ...production, LOG_HASH_KEY: key }).LOG_HASH_KEY).toBe(key);
  });

  it('los mensajes de error nunca muestran el valor de la clave', () => {
    const shortSecret = 'clave-secreta-corta';
    let message = '';
    try {
      loadEnv({ ...base, LOG_HASH_KEY: shortSecret });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('LOG_HASH_KEY');
    expect(message).not.toContain(shortSecret);
  });
});

describe('loadEnv: correo de verificación (Resend)', () => {
  const production = {
    ...base,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://app.example.com',
    LOG_HASH_KEY: 'k'.repeat(32),
  };

  it('en desarrollo y pruebas es opcional: sin ninguna variable no hay proveedor', () => {
    const env = loadEnv({ ...base });
    expect(env.RESEND_API_KEY).toBeUndefined();
    expect(env.EMAIL_FROM).toBeUndefined();
    expect(env.EMAIL_LOGO_URL).toBeUndefined();
  });

  it('acepta la clave y el remitente juntos, en cualquiera de los dos formatos del remitente', () => {
    for (const from of ['hola@example.com', 'Evolución Canina <hola@example.com>']) {
      const env = loadEnv({ ...base, RESEND_API_KEY: 'r'.repeat(24), EMAIL_FROM: from });
      expect(env.EMAIL_FROM).toBe(from);
      expect(env.RESEND_API_KEY).toBe('r'.repeat(24));
    }
  });

  it('las dos variables van juntas: una sin la otra se rechaza', () => {
    expect(() => loadEnv({ ...base, RESEND_API_KEY: 'r'.repeat(24) })).toThrow(
      /EMAIL_FROM: es obligatoria si se define RESEND_API_KEY/,
    );
    expect(() => loadEnv({ ...base, EMAIL_FROM: 'hola@example.com' })).toThrow(
      /RESEND_API_KEY: es obligatoria si se define EMAIL_FROM/,
    );
  });

  it('son obligatorias en producción', () => {
    expect(() => loadEnv(production)).toThrow(/RESEND_API_KEY: es obligatoria en producción/);
    expect(() => loadEnv(production)).toThrow(/EMAIL_FROM: es obligatoria en producción/);
    expect(loadEnv({ ...production, ...emailVars }).EMAIL_FROM).toBe(emailVars.EMAIL_FROM);
  });

  it.each([
    ['con espacios', 'r'.repeat(10) + ' ' + 'r'.repeat(10)],
    ['demasiado corta', 'r'.repeat(15)],
    ['vacía', ''],
  ])('rechaza una clave %s sin mostrarla', (_name, key) => {
    let message = '';
    try {
      loadEnv({ ...base, RESEND_API_KEY: key, EMAIL_FROM: 'hola@example.com' });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('RESEND_API_KEY');
    if (key.trim() !== '') expect(message).not.toContain(key);
  });

  it.each([
    'sin-arroba',
    'Nombre <>',
    'Nombre <sin-arroba>',
    'hola@example.com\r\nBcc: otro@example.com',
    'a@b',
    '<hola@example.com>',
    '',
  ])('rechaza el remitente inválido %j', (from) => {
    expect(() => loadEnv({ ...base, RESEND_API_KEY: 'r'.repeat(24), EMAIL_FROM: from })).toThrow(
      /EMAIL_FROM/,
    );
  });

  it('el mensaje de error de la clave nunca incluye su valor', () => {
    const secret = 're_clave_secreta_con_espacios dentro';
    let message = '';
    try {
      loadEnv({ ...base, RESEND_API_KEY: secret, EMAIL_FROM: 'hola@example.com' });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toContain('clave_secreta');
    expect(message).not.toContain(secret);
  });

  it('EMAIL_LOGO_URL: solo una URL pública https sin credenciales', () => {
    expect(
      loadEnv({ ...base, EMAIL_LOGO_URL: 'https://cdn.example.com/logo.png' }).EMAIL_LOGO_URL,
    ).toBe('https://cdn.example.com/logo.png');
    for (const url of [
      'http://cdn.example.com/logo.png',
      'https://usuario:clave@cdn.example.com/logo.png',
      '/ruta/local/logo.png',
      'C:\\Users\\logo.png',
      'file:///logo.png',
      'no es una url',
      '',
    ]) {
      expect(() => loadEnv({ ...base, EMAIL_LOGO_URL: url })).toThrow(/EMAIL_LOGO_URL/);
    }
  });

  it('el logotipo es opcional incluso en producción', () => {
    expect(loadEnv({ ...production, ...emailVars }).EMAIL_LOGO_URL).toBeUndefined();
  });
});

describe('loadEnv: DEV_MAILBOX (buzón de correo de desarrollo)', () => {
  const productionBase = {
    ...base,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://app.example.com',
    LOG_HASH_KEY: 'k'.repeat(40),
  };

  it('está desactivado por defecto', () => {
    expect(loadEnv({ ...base }).DEV_MAILBOX).toBe(false);
    expect(loadEnv({ ...base, DEV_MAILBOX: 'false' }).DEV_MAILBOX).toBe(false);
  });

  it('se activa solo con DEV_MAILBOX=true en desarrollo', () => {
    expect(loadEnv({ ...base, DEV_MAILBOX: 'true' }).DEV_MAILBOX).toBe(true);
    expect(loadEnv({ ...base, NODE_ENV: 'development', DEV_MAILBOX: 'true' }).DEV_MAILBOX).toBe(
      true,
    );
  });

  it('no se puede habilitar en producción ni, por precaución, en pruebas', () => {
    expect(() => loadEnv({ ...productionBase, ...emailVars, DEV_MAILBOX: 'true' })).toThrow(
      /DEV_MAILBOX: solo puede activarse con NODE_ENV=development/,
    );
    expect(() => loadEnv({ ...productionBase, DEV_MAILBOX: 'true' })).toThrow(
      /DEV_MAILBOX: solo puede activarse con NODE_ENV=development/,
    );
    expect(() => loadEnv({ ...base, NODE_ENV: 'test', DEV_MAILBOX: 'true' })).toThrow(
      /DEV_MAILBOX/,
    );
  });

  it('desactivado no afecta a producción', () => {
    expect(loadEnv({ ...productionBase, ...emailVars, DEV_MAILBOX: 'false' }).DEV_MAILBOX).toBe(
      false,
    );
  });

  it('no se combina con las credenciales de Resend', () => {
    expect(() => loadEnv({ ...base, ...emailVars, DEV_MAILBOX: 'true' })).toThrow(
      /DEV_MAILBOX: no se puede combinar/,
    );
  });

  it('solo admite "true" o "false" y los errores no muestran el valor', () => {
    expect(() => loadEnv({ ...base, DEV_MAILBOX: 'yes' })).toThrow(/DEV_MAILBOX/);
    expect(() => loadEnv({ ...base, DEV_MAILBOX: '1' })).toThrow(/DEV_MAILBOX/);
    try {
      loadEnv({ ...base, DEV_MAILBOX: 'valor-raro-xyz' });
    } catch (error) {
      expect(String(error)).not.toContain('valor-raro-xyz');
    }
  });
});

describe('loadEnv: DATABASE_POOL_MAX', () => {
  it('sin la variable es undefined (cada entorno aplica su valor por defecto)', () => {
    expect(loadEnv({ ...base }).DATABASE_POOL_MAX).toBeUndefined();
  });

  it.each([1, 5, 10, 20])('acepta %i y lo devuelve como número', (value) => {
    expect(loadEnv({ ...base, DATABASE_POOL_MAX: String(value) }).DATABASE_POOL_MAX).toBe(value);
  });

  it.each(['0', '21', '100', '-1', '5.5', '05', ' 5', '5 ', '', 'cinco', '1e1'])(
    'rechaza %j (entero entre 1 y 20)',
    (value) => {
      expect(() => loadEnv({ ...base, DATABASE_POOL_MAX: value })).toThrow(/DATABASE_POOL_MAX/);
    },
  );
});
