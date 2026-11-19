import { emailSchema } from '@dog-training/shared';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { EmailLogId } from '../logging/emailLogId.js';
import { requestLogFields, type SecurityLogger } from '../logging/securityLog.js';
import type { RateLimitStoreFactory } from './postgresRateLimitStore.js';

// Límites de peticiones de registro y login.
//
// Finalidad: frenar la fuerza bruta contra el login y acotar el coste del hash Argon2id (unos 80 ms de
// CPU y 64 MiB por intento), que de otro modo permitiría saturar el servidor.
//
// LIMITACIONES (importantes):
//  - ALMACÉN. Con `storeFactory` (así lo conecta server.ts) los contadores viven en PostgreSQL
//    (postgresRateLimitStore.ts): se comparten entre instancias, sobreviven a los reinicios y, si la
//    base de datos falla, la petición falla cerrada (500). Sin `storeFactory` (pruebas unitarias) se
//    usa el almacén EN MEMORIA de la biblioteca, que es por proceso y no se comparte.
//  - Se limita por IP: un cliente abusivo bloquea a quien comparta su IP (oficina, NAT). Con
//    TRUST_PROXY mal configurado, o todos comparten la IP del proxy o un cliente puede falsificar la
//    suya (ver config/http.ts y .env.example).
//  - No hay bloqueo de cuentas: el límite por correo + IP solo afecta a quien ataca desde esa IP.

export interface RateLimitRule {
  windowMs: number;
  limit: number;
}

export interface RateLimitSettings {
  // Registros por IP (cuentan todas las peticiones, también las rechazadas).
  registerPerIp: RateLimitRule;
  // Peticiones de login por IP (cuentan todas).
  loginPerIp: RateLimitRule;
  // Intentos de login FALLIDOS por combinación correo + IP (un login correcto no consume cupo).
  loginFailuresPerEmailIp: RateLimitRule;
  // Reenvíos de la verificación de correo por IP y por correo + IP (cuentan todas las peticiones,
  // incluso las "aceptadas": evitan usar el reenvío para inundar de correos una bandeja).
  resendPerIp: RateLimitRule;
  resendPerEmailIp: RateLimitRule;
  // Confirmaciones de verificación por IP (el token tiene 256 bits: esto solo acota el abuso).
  verifyPerIp: RateLimitRule;
}

const MINUTE_MS = 60 * 1000;

export const DEFAULT_RATE_LIMITS: RateLimitSettings = {
  registerPerIp: { windowMs: 60 * MINUTE_MS, limit: 5 },
  loginPerIp: { windowMs: 15 * MINUTE_MS, limit: 10 },
  loginFailuresPerEmailIp: { windowMs: 15 * MINUTE_MS, limit: 5 },
  resendPerIp: { windowMs: 60 * MINUTE_MS, limit: 5 },
  resendPerEmailIp: { windowMs: 60 * MINUTE_MS, limit: 3 },
  verifyPerIp: { windowMs: 15 * MINUTE_MS, limit: 10 },
};

export interface RateLimiters {
  // Se montan ANTES de analizar el cuerpo (no lo necesitan).
  registerIp: RequestHandler;
  loginIp: RequestHandler;
  // Se monta DESPUÉS de analizar el cuerpo (usa el correo) y antes de la validación completa.
  loginEmailIp: RequestHandler;
  // Verificación de correo: el de IP va antes de analizar el cuerpo; el de correo + IP, después.
  resendIp: RequestHandler;
  resendEmailIp: RequestHandler;
  verifyIp: RequestHandler;
}

export interface RateLimiterDependencies {
  logger: SecurityLogger;
  emailLogId: EmailLogId;
  // Crea el almacén de contadores de cada limitador (uno distinto por limitador). Sin él se usa el
  // almacén en memoria de express-rate-limit (pruebas y desarrollo sin base de datos).
  storeFactory?: RateLimitStoreFactory;
}

// La IP es la que calcula Express (req.ip) según TRUST_PROXY; las IPv6 se agrupan por subred (/56)
// para que un atacante no obtenga un cupo nuevo en cada dirección de su bloque.
const clientKey = (req: Request): string => ipKeyGenerator(req.ip ?? 'desconocida');

// Correo normalizado del cuerpo, o undefined si no es un correo válido (esa petición fallará en la
// validación; no necesita cupo propio).
const emailOf = (req: Request): string | undefined => {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null) return undefined;
  const result = emailSchema.safeParse((body as { email?: unknown }).email);
  return result.success ? result.data : undefined;
};

export const createRateLimiters = (
  settings: RateLimitSettings,
  { logger, emailLogId, storeFactory }: RateLimiterDependencies,
): RateLimiters => {
  const build = (
    name: string,
    rule: RateLimitRule,
    options: {
      key: (req: Request) => string;
      skip?: (req: Request) => boolean;
      skipSuccessfulRequests?: boolean;
      withEmailId?: boolean;
    },
  ): RequestHandler =>
    rateLimit({
      windowMs: rule.windowMs,
      limit: rule.limit,
      // Cabeceras estándar (RateLimit y RateLimit-Policy); Retry-After lo añade la biblioteca al
      // rechazar. Sin las cabeceras antiguas X-RateLimit-*.
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      keyGenerator: options.key,
      ...(storeFactory ? { store: storeFactory(name, rule) } : {}),
      ...(options.skip ? { skip: options.skip } : {}),
      skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
      // Respuesta genérica: no revela qué límite se agotó ni nada de la cuenta.
      handler: (req, res) => {
        const email = options.withEmailId ? emailOf(req) : undefined;
        logger.log('rate_limited', {
          ...requestLogFields(req),
          status: 429,
          ip: req.ip,
          limiter: name,
          ...(email ? { emailId: emailLogId(email) } : {}),
        });
        res.status(429).json({
          error: {
            code: 'RATE_LIMITED',
            message: 'Demasiados intentos. Inténtalo de nuevo más tarde',
          },
        });
      },
    });

  return {
    registerIp: build('register_ip', settings.registerPerIp, { key: clientKey }),
    loginIp: build('login_ip', settings.loginPerIp, { key: clientKey }),
    loginEmailIp: build('login_email_ip', settings.loginFailuresPerEmailIp, {
      key: (req) => `${emailOf(req) ?? ''}|${clientKey(req)}`,
      skip: (req) => emailOf(req) === undefined,
      // Un login correcto (< 400) no consume cupo: solo cuentan los fallos.
      skipSuccessfulRequests: true,
      withEmailId: true,
    }),
    resendIp: build('resend_ip', settings.resendPerIp, { key: clientKey }),
    // Cuentan TODAS las peticiones: una respuesta 202 no libera cupo.
    resendEmailIp: build('resend_email_ip', settings.resendPerEmailIp, {
      key: (req) => `${emailOf(req) ?? ''}|${clientKey(req)}`,
      skip: (req) => emailOf(req) === undefined,
      withEmailId: true,
    }),
    verifyIp: build('verify_ip', settings.verifyPerIp, { key: clientKey }),
  };
};
