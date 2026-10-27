import { Resend } from 'resend';
import type { EmailMessage, Mailer, SendEmailResult } from './mailer.js';

// Adaptador de Resend (SDK oficial `resend`). Aísla el SDK del resto del servidor.
//
// Detalles que importan:
//  - El SDK devuelve `{ data, error }` en lugar de lanzar los errores de la API; las caídas de red las
//    convierte en un error `application_error`. Aun así se captura cualquier excepción.
//  - Tiempo límite por envío (AbortSignal): una caída del proveedor no debe colgar la petición.
//  - Fuera de producción el SDK imprime con console.error el cuerpo de los errores de la API, que puede
//    incluir direcciones de correo. Se desactiva ese método interno (hay un test que lo comprueba).
//  - Nunca se devuelve ni se registra el mensaje de error del proveedor: solo un código corto.

export const DEFAULT_SEND_TIMEOUT_MS = 10_000;

const ERROR_CODE_PATTERN = /^[A-Za-z0-9_.-]{1,40}$/;

// Lo mínimo del cliente de Resend que usamos (permite sustituirlo en las pruebas).
export interface ResendClientLike {
  emails: {
    send(
      payload: { from: string; to: string[]; subject: string; html: string; text: string },
      options?: { signal?: AbortSignal },
    ): Promise<{ data: unknown; error: { name: string } | null }>;
  };
}

export interface ResendMailerOptions {
  apiKey: string;
  // Remitente validado en la configuración ("correo@dominio" o "Nombre <correo@dominio>"). Debe
  // pertenecer a un dominio verificado en Resend.
  from: string;
  timeoutMs?: number;
  // Solo para pruebas.
  client?: ResendClientLike;
}

const createQuietResendClient = (apiKey: string): ResendClientLike => {
  const client = new Resend(apiKey);
  Object.defineProperty(client, 'logError', { value: () => {} });
  return client;
};

const safeErrorCode = (name: unknown): string =>
  typeof name === 'string' && ERROR_CODE_PATTERN.test(name) ? name : 'unknown';

export const createResendMailer = ({
  apiKey,
  from,
  timeoutMs = DEFAULT_SEND_TIMEOUT_MS,
  client,
}: ResendMailerOptions): Mailer => {
  const resend = client ?? createQuietResendClient(apiKey);

  return {
    async send(message: EmailMessage): Promise<SendEmailResult> {
      try {
        const { error } = await resend.emails.send(
          {
            from,
            to: [message.to],
            subject: message.subject,
            html: message.html,
            text: message.text,
          },
          { signal: AbortSignal.timeout(timeoutMs) },
        );
        if (error) {
          return { ok: false, reason: 'provider_error', errorCode: safeErrorCode(error.name) };
        }
        return { ok: true };
      } catch {
        return { ok: false, reason: 'provider_error', errorCode: 'exception' };
      }
    },
  };
};
