import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { EmailMessage, Mailer, SendEmailResult } from './mailer.js';

// Buzón de correo de DESARROLLO: en lugar de enviar el mensaje, lo guarda como un archivo HTML en una
// carpeta local ignorada por Git para abrirlo en el navegador y pulsar el enlace de verificación.
//
// Decisiones de seguridad:
//  - Sin superficie HTTP: no hay ninguna ruta que devuelva mensajes ni tokens.
//  - Nada en los logs: ni el enlace, ni el token, ni la dirección del destinatario, ni la ruta del
//    archivo. Un fallo devuelve solo un código corto.
//  - Solo se activa con DEV_MAILBOX=true y NODE_ENV=development (lo valida config/env.ts); no se usa
//    junto con Resend y no modifica su adaptador.
//  - En PostgreSQL el token sigue guardándose solo como hash; el archivo es una copia del correo que
//    caduca igual que el enlace (24 h, un solo uso) y solo se conservan los últimos mensajes.

export const DEV_MAILBOX_DIR_NAME = '.dev-mailbox';
export const DEFAULT_MAX_MESSAGES = 20;

// Raíz del monorepo (server/src/email o server/dist/email -> ../../..).
export const defaultDevMailboxDir = (): string =>
  path.resolve(import.meta.dirname, '../../..', DEV_MAILBOX_DIR_NAME);

const MESSAGE_FILE = /^\d{13}-[0-9a-f]{8}\.html$/;
export const LATEST_FILE = 'latest.html';

const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );

const renderFile = (message: EmailMessage): string =>
  `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Correo de desarrollo</title></head>
<body>
<div style="font:14px system-ui,sans-serif;background:#fef3c7;border-bottom:1px solid #f59e0b;padding:8px 12px">
<strong>Buzón de desarrollo</strong> (no se ha enviado ningún correo real) · Para: ${escapeHtml(message.to)} · Asunto: ${escapeHtml(message.subject)}
</div>
${message.html}
</body>
</html>
`;

export interface DevMailboxOptions {
  dir: string;
  maxMessages?: number;
}

export const createDevMailboxMailer = ({
  dir,
  maxMessages = DEFAULT_MAX_MESSAGES,
}: DevMailboxOptions): Mailer => ({
  async send(message: EmailMessage): Promise<SendEmailResult> {
    try {
      await mkdir(dir, { recursive: true });
      const content = renderFile(message);
      const name = `${Date.now().toString().padStart(13, '0')}-${randomBytes(4).toString('hex')}.html`;
      await writeFile(path.join(dir, name), content, { mode: 0o600 });
      await writeFile(path.join(dir, LATEST_FILE), content, { mode: 0o600 });

      // Conserva solo los últimos mensajes (los nombres ordenan cronológicamente).
      const files = (await readdir(dir)).filter((file) => MESSAGE_FILE.test(file)).sort();
      await Promise.all(
        files
          .slice(0, Math.max(0, files.length - maxMessages))
          .map((file) => rm(path.join(dir, file), { force: true })),
      );
      return { ok: true };
    } catch {
      return { ok: false, reason: 'provider_error', errorCode: 'dev_mailbox_write' };
    }
  },
});
