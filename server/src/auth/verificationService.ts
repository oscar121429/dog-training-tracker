import { buildVerificationUrl, renderVerificationEmail } from '../email/verificationEmail.js';
import type { Mailer } from '../email/mailer.js';
import { errorCodeOf, type SecurityLogger } from '../logging/securityLog.js';
import type { AuthRepositories } from './authService.js';
import { createBackgroundTasks, type BackgroundTasks } from './backgroundTasks.js';
import type { UserRepository } from './userRepository.js';
import { VERIFICATION_TOKEN_TTL_HOURS } from './verificationPolicy.js';
import {
  generateVerificationToken,
  hashVerificationToken,
  isValidVerificationToken,
} from './verificationTokens.js';

// Verificación de correo: envío del enlace, reenvío y consumo del token. Sin Express.

export type VerifyEmailResult =
  { ok: true; userId: string } | { ok: false; error: 'INVALID_TOKEN' };

export interface DeliverVerificationInput {
  userId: string;
  // Dirección del destinatario (solo se usa para enviar; nunca se registra).
  email: string;
  // Token en claro: solo existe aquí y en el correo.
  token: string;
}

export interface VerificationService {
  // Envía el correo de verificación de un token YA creado (registro). Nunca lanza: devuelve si se
  // pudo entregar al proveedor. Un fallo no deja nada inconsistente (la cuenta y el token existen) y
  // la persona puede pedir el reenvío.
  deliver(input: DeliverVerificationInput): Promise<{ delivered: boolean }>;

  // Solicita un reenvío. Es GENÉRICO e inmediato: la petición HTTP se responde igual exista o no la
  // cuenta, esté verificada o no, y el trabajo (consultar, crear el token, enviar) se hace después en
  // segundo plano, de modo que ni la respuesta ni su tiempo revelan si un correo está registrado.
  // Nunca lanza.
  requestResend(email: string): void;

  // Consume el token y marca el correo como verificado en una única transacción. Token inválido,
  // desconocido, ya usado, invalidado por un reenvío o caducado: el mismo resultado.
  verify(token: unknown): Promise<VerifyEmailResult>;

  // Espera a los reenvíos en curso (apagado ordenado del servidor y pruebas).
  drain(): Promise<void>;
}

export interface VerificationServiceDeps {
  // Lecturas fuera de transacción.
  users: UserRepository;
  runInTransaction<T>(fn: (repositories: AuthRepositories) => Promise<T>): Promise<T>;
  mailer: Mailer;
  // APP_ORIGIN: el enlace del correo apunta a /verify-email de la web.
  appOrigin: string;
  // EMAIL_LOGO_URL (opcional).
  logoUrl?: string | undefined;
  logger: SecurityLogger;
  // Solo para pruebas.
  generateToken?: () => string;
  background?: BackgroundTasks;
}

export const createVerificationService = (deps: VerificationServiceDeps): VerificationService => {
  const { users, runInTransaction, mailer, appOrigin, logoUrl, logger } = deps;
  const newToken = deps.generateToken ?? generateVerificationToken;
  const background =
    deps.background ??
    createBackgroundTasks((error) => {
      logger.log('verification_resend_failed', { errorCode: errorCodeOf(error) });
    });

  const deliver: VerificationService['deliver'] = async ({ userId, email, token }) => {
    try {
      const rendered = renderVerificationEmail({
        verifyUrl: buildVerificationUrl(appOrigin, token),
        logoUrl,
        ttlHours: VERIFICATION_TOKEN_TTL_HOURS,
      });
      const result = await mailer.send({ to: email, ...rendered });

      if (result.ok) {
        logger.log('verification_email_sent', { userId });
        return { delivered: true };
      }
      if (result.reason === 'not_configured') {
        // Sin proveedor configurado no hay nada que reintentar: solo se deja constancia.
        logger.log('verification_email_skipped', { userId });
        return { delivered: false };
      }
      logger.log('verification_email_failed', { userId, errorCode: result.errorCode ?? 'unknown' });
      return { delivered: false };
    } catch (error) {
      logger.log('verification_email_failed', { userId, errorCode: errorCodeOf(error) });
      return { delivered: false };
    }
  };

  return {
    deliver,

    requestResend(email) {
      background.run(async () => {
        const user = await users.findByEmail(email);
        // Cuenta inexistente o ya verificada: no se hace nada (y nada lo delata hacia fuera).
        if (!user || user.emailVerified) return;

        const token = newToken();
        const issued = await runInTransaction(({ verificationTokens }) =>
          verificationTokens.replaceUnconsumed({
            tokenHash: hashVerificationToken(token),
            userId: user.id,
          }),
        );
        // En enfriamiento (ya se envió uno hace menos de un minuto) o usuario eliminado: se ignora.
        if (!issued.issued) return;

        await deliver({ userId: user.id, email: user.email, token });
      });
    },

    async verify(token) {
      if (!isValidVerificationToken(token)) return { ok: false, error: 'INVALID_TOKEN' };
      const tokenHash = hashVerificationToken(token);

      // Consumir el token y verificar la cuenta, juntos: si falla la segunda operación se deshace la
      // primera y el enlace sigue siendo válido para reintentarlo.
      return runInTransaction<VerifyEmailResult>(async ({ users: txUsers, verificationTokens }) => {
        const consumed = await verificationTokens.consume(tokenHash);
        if (!consumed) return { ok: false, error: 'INVALID_TOKEN' };
        await txUsers.markEmailVerified(consumed.userId);
        return { ok: true, userId: consumed.userId };
      });
    },

    drain: () => background.drain(),
  };
};
