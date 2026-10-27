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
    LOG_HASH_KEY: z.string().optional(),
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
