// Envío de correo detrás de una interfaz: el resto del servidor solo conoce `Mailer`, así que se prueba
// con un proveedor simulado y nunca se hacen llamadas reales en los tests.

export interface EmailMessage {
  // Dirección del destinatario (nunca se registra en los logs).
  to: string;
  subject: string;
  html: string;
  text: string;
}

// Los fallos esperados son un valor devuelto, no una excepción: enviar un correo no debe poder
// tumbar una petición. `errorCode` es un código corto del proveedor (nunca su mensaje, que podría
// contener la dirección del destinatario u otros datos).
export type SendEmailResult =
  { ok: true } | { ok: false; reason: 'not_configured' | 'provider_error'; errorCode?: string };

export interface Mailer {
  send(message: EmailMessage): Promise<SendEmailResult>;
}

// Sin credenciales de proveedor no se envía nada: ni llamadas de red ni registro del mensaje (que
// contiene el enlace con el token). Es el comportamiento en desarrollo hasta que se configuren
// RESEND_API_KEY y EMAIL_FROM.
export const createDisabledMailer = (): Mailer => ({
  async send() {
    return { ok: false, reason: 'not_configured' };
  },
});
