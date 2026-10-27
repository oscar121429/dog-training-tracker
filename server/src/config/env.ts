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
  })
  .superRefine((env, context) => {
    // Los mensajes nunca incluyen el valor de la variable.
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
  .transform((env) => ({ ...env, APP_ORIGIN: env.APP_ORIGIN ?? DEFAULT_DEV_APP_ORIGIN }));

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
