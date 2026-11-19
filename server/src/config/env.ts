import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';

// Carga el .env de la raíz del monorepo si existe (en producción se usan variables reales). Es una
// función explícita, que invoca server.ts, para que importar este módulo (p. ej. en tests unitarios)
// no lea ningún .env.
export const loadDotEnvFile = (): void => {
  try {
    process.loadEnvFile(path.resolve(import.meta.dirname, '../../../.env'));
  } catch {
    // Sin .env: se validará igualmente lo que haya en process.env.
  }
};

// Origen por defecto de la web en desarrollo (servidor de Vite).
export const DEFAULT_DEV_APP_ORIGIN = 'http://localhost:5173';

// Longitud mínima de la clave del HMAC con el que se identifican los correos en los logs.
export const LOG_HASH_KEY_MIN_LENGTH = 32;

// TRUST_PROXY: solo "false" o un número de saltos de proxy (1 a 10). Se rechaza "true", que haría
// confiar en cualquier cabecera X-Forwarded-For y permitiría falsificar la IP para eludir los límites.
const TRUST_PROXY_HOPS = /^([1-9]|10)$/;

// Correo de verificación (Resend). RESEND_API_KEY y EMAIL_FROM van juntos y son obligatorios en
// producción; sin ellos no se envía ningún correo (ver email/mailer.ts).
export const RESEND_API_KEY_MIN_LENGTH = 16;

// EMAIL_FROM: "correo@dominio" o "Nombre <correo@dominio>". Sin saltos de línea (inyección de
// cabeceras) ni caracteres de control.
const isValidEmailFrom = (value: string): boolean => {
  if (Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
    return false;
  }
  const named = /^[^<>"]{1,100}<([^<>\s]+)>$/.exec(value.trim());
  const address = named?.[1] ?? value.trim();
  return z.email().safeParse(address).success;
};

// EMAIL_LOGO_URL: URL pública https (sin credenciales) de la imagen del logotipo para el correo.
const isHttpsPublicUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
};

// Un origen "exacto": esquema + host (+ puerto), sin ruta, barra final, credenciales ni consulta, y
// escrito tal como lo envía el navegador en la cabecera Origin (esquema y host en minúsculas).
const isExactOrigin = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
};

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z
      .string()
      .min(1)
      .refine((value) => /^postgres(ql)?:\/\//.test(value), {
        message: 'debe empezar por postgresql://',
      }),
    APP_ORIGIN: z.string().min(1).optional(),
    TRUST_PROXY: z.string().optional(),
    // Conexiones máximas del pool de PostgreSQL (1 a 20). Sin ella: 10 en el servidor de larga duración y 5
    // en Vercel (cada instancia serverless tiene su propio pool).
    DATABASE_POOL_MAX: z.string().optional(),
    // Registro de cuentas nuevas: cerrado salvo que valga exactamente "true".
    REGISTRATION_OPEN: z.enum(['true', 'false']).optional(),
    LOG_HASH_KEY: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
    EMAIL_LOGO_URL: z.string().optional(),
    // Buzón de correo de desarrollo (email/devMailbox.ts). Desactivado por defecto.
    DEV_MAILBOX: z.enum(['true', 'false']).optional(),
  })
  .superRefine((env, context) => {
    // Los mensajes nunca incluyen el valor de la variable.
    if (
      env.TRUST_PROXY !== undefined &&
      env.TRUST_PROXY !== 'false' &&
      !TRUST_PROXY_HOPS.test(env.TRUST_PROXY)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['TRUST_PROXY'],
        message:
          'debe ser "false" o el número de saltos de proxy de confianza (1 a 10); no se admite "true"',
      });
    }
    if (env.DATABASE_POOL_MAX !== undefined && !/^([1-9]|1[0-9]|20)$/.test(env.DATABASE_POOL_MAX)) {
      context.addIssue({
        code: 'custom',
        path: ['DATABASE_POOL_MAX'],
        message: 'debe ser un entero entre 1 y 20',
      });
    }
    // Correo (Resend): ambas variables juntas; obligatorias en producción. Los mensajes nunca
    // incluyen el valor (la clave es un secreto).
    if (env.RESEND_API_KEY !== undefined) {
      if (/\s/.test(env.RESEND_API_KEY) || env.RESEND_API_KEY.length < RESEND_API_KEY_MIN_LENGTH) {
        context.addIssue({
          code: 'custom',
          path: ['RESEND_API_KEY'],
          message: `no es una clave válida (sin espacios y de al menos ${RESEND_API_KEY_MIN_LENGTH} caracteres)`,
        });
      }
    }
    if (env.EMAIL_FROM !== undefined && !isValidEmailFrom(env.EMAIL_FROM)) {
      context.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'debe ser una dirección de correo o "Nombre <correo@dominio>"',
      });
    }
    if (env.RESEND_API_KEY !== undefined && env.EMAIL_FROM === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'es obligatoria si se define RESEND_API_KEY',
      });
    }
    if (env.EMAIL_FROM !== undefined && env.RESEND_API_KEY === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'es obligatoria si se define EMAIL_FROM',
      });
    }
    // El buzón de desarrollo guarda los enlaces de verificación en disco: solo con
    // NODE_ENV=development y nunca junto con un proveedor real de correo.
    if (env.DEV_MAILBOX === 'true') {
      if (env.NODE_ENV !== 'development') {
        context.addIssue({
          code: 'custom',
          path: ['DEV_MAILBOX'],
          message: 'solo puede activarse con NODE_ENV=development (nunca en producción)',
        });
      }
      if (env.RESEND_API_KEY !== undefined || env.EMAIL_FROM !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['DEV_MAILBOX'],
          message: 'no se puede combinar con RESEND_API_KEY / EMAIL_FROM',
        });
      }
    }
    if (env.NODE_ENV === 'production') {
      for (const name of ['RESEND_API_KEY', 'EMAIL_FROM'] as const) {
        if (env[name] === undefined) {
          context.addIssue({
            code: 'custom',
            path: [name],
            message: 'es obligatoria en producción',
          });
        }
      }
    }
    if (env.EMAIL_LOGO_URL !== undefined && !isHttpsPublicUrl(env.EMAIL_LOGO_URL)) {
      context.addIssue({
        code: 'custom',
        path: ['EMAIL_LOGO_URL'],
        message: 'debe ser una URL pública https, sin credenciales',
      });
    }
    if (env.LOG_HASH_KEY === undefined) {
      if (env.NODE_ENV === 'production') {
        context.addIssue({
          code: 'custom',
          path: ['LOG_HASH_KEY'],
          message: 'es obligatoria en producción',
        });
      }
    } else if (env.LOG_HASH_KEY.length < LOG_HASH_KEY_MIN_LENGTH) {
      context.addIssue({
        code: 'custom',
        path: ['LOG_HASH_KEY'],
        message: `debe tener al menos ${LOG_HASH_KEY_MIN_LENGTH} caracteres`,
      });
    }
    if (env.APP_ORIGIN === undefined) {
      if (env.NODE_ENV === 'production') {
        context.addIssue({
          code: 'custom',
          path: ['APP_ORIGIN'],
          message: 'es obligatoria en producción',
        });
      }
      return;
    }
    if (!isExactOrigin(env.APP_ORIGIN)) {
      context.addIssue({
        code: 'custom',
        path: ['APP_ORIGIN'],
        message:
          'debe ser un origen http(s) exacto, sin ruta ni barra final (p. ej. https://app.example.com)',
      });
    } else if (env.NODE_ENV === 'production' && !env.APP_ORIGIN.startsWith('https://')) {
      context.addIssue({
        code: 'custom',
        path: ['APP_ORIGIN'],
        message: 'debe usar https en producción',
      });
    }
  })
  .transform((env) => ({
    ...env,
    APP_ORIGIN: env.APP_ORIGIN ?? DEFAULT_DEV_APP_ORIGIN,
    DEV_MAILBOX: env.DEV_MAILBOX === 'true',
    // Sin valor (undefined) cada entorno usa su valor por defecto.
    DATABASE_POOL_MAX:
      env.DATABASE_POOL_MAX === undefined ? undefined : Number(env.DATABASE_POOL_MAX),
    // Cerrado por defecto (variable ausente o "false").
    REGISTRATION_OPEN: env.REGISTRATION_OPEN === 'true',
    // false (por defecto) o el número de saltos que Express debe considerar de confianza.
    TRUST_PROXY:
      env.TRUST_PROXY === undefined || env.TRUST_PROXY === 'false'
        ? (false as const)
        : Number(env.TRUST_PROXY),
    // Sin clave (solo se permite fuera de producción) se usa una efímera por proceso: los
    // identificadores de correo de los logs no se podrán correlacionar entre reinicios.
    LOG_HASH_KEY: env.LOG_HASH_KEY ?? randomBytes(32).toString('hex'),
  }));

export type Env = z.infer<typeof envSchema>;

export const loadEnv = (source: NodeJS.ProcessEnv = process.env): Env => {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Solo se muestran nombres de variables y motivo; nunca sus valores.
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Variables de entorno inválidas:\n${details}`);
  }
  return result.data;
};
