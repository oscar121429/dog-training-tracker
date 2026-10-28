import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEV_MAILBOX_DIR_NAME,
  LATEST_FILE,
  createDevMailboxMailer,
  defaultDevMailboxDir,
} from './devMailbox.js';
import type { EmailMessage } from './mailer.js';

const TOKEN = 'T'.repeat(43);
const message = (overrides: Partial<EmailMessage> = {}): EmailMessage => ({
  to: 'ana@example.com',
  subject: 'Confirma tu correo',
  html: `<p><a href="http://localhost:5173/verify-email#token=${TOKEN}">Confirmar</a></p>`,
  text: `http://localhost:5173/verify-email#token=${TOKEN}`,
  ...overrides,
});

describe('createDevMailboxMailer', () => {
  let dir: string;
  const consoleSpies = () =>
    (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'dev-mailbox-test-'));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('guarda el mensaje como HTML con el enlace y lo deja en latest.html', async () => {
    expect(await createDevMailboxMailer({ dir }).send(message())).toEqual({ ok: true });

    const files = await readdir(dir);
    expect(files).toContain(LATEST_FILE);
    expect(files.filter((file) => file !== LATEST_FILE)).toHaveLength(1);
    const latest = await readFile(path.join(dir, LATEST_FILE), 'utf8');
    expect(latest).toContain(`/verify-email#token=${TOKEN}`);
    expect(latest).toContain('no se ha enviado ningún correo real');
    expect(latest).toContain('ana@example.com');
  });

  it('escapa el destinatario y el asunto en la cabecera del archivo', async () => {
    await createDevMailboxMailer({ dir }).send(
      message({ to: '"><script>x()</script>@example.com', subject: '<b>hola</b>' }),
    );
    const latest = await readFile(path.join(dir, LATEST_FILE), 'utf8');
    expect(latest).not.toContain('<script>x()');
    expect(latest).not.toContain('<b>hola</b>');
    expect(latest).toContain('&lt;script&gt;');
  });

  it('no escribe nada en la consola ni en los logs', async () => {
    const spies = consoleSpies();
    const stdout = vi.spyOn(process.stdout, 'write');
    const stderr = vi.spyOn(process.stderr, 'write');
    await createDevMailboxMailer({ dir }).send(message());
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(stdout).not.toHaveBeenCalled();
    expect(stderr).not.toHaveBeenCalled();
  });

  it('conserva solo los últimos mensajes y no toca otros archivos', async () => {
    await writeFile(path.join(dir, 'notas.txt'), 'no tocar');
    const mailer = createDevMailboxMailer({ dir, maxMessages: 2 });
    for (let i = 0; i < 4; i += 1) {
      expect((await mailer.send(message({ subject: `Mensaje ${i}` }))).ok).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const files = await readdir(dir);
    expect(files.filter((file) => /^\d{13}-[0-9a-f]{8}\.html$/.test(file))).toHaveLength(2);
    expect(files).toContain('notas.txt');
    expect(await readFile(path.join(dir, LATEST_FILE), 'utf8')).toContain('Mensaje 3');
  });

  it('un fallo de escritura devuelve un código corto, sin lanzar ni filtrar la ruta o el contenido', async () => {
    const blocker = path.join(dir, 'archivo');
    await writeFile(blocker, 'x');
    const spies = consoleSpies();
    // "dir" es un archivo: crear la carpeta o escribir dentro falla.
    const result = await createDevMailboxMailer({ dir: blocker }).send(message());

    expect(result).toEqual({ ok: false, reason: 'provider_error', errorCode: 'dev_mailbox_write' });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(JSON.stringify(result)).not.toContain(dir);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('defaultDevMailboxDir', () => {
  it('es la carpeta .dev-mailbox de la raíz del monorepo, ignorada por Git y por Prettier', () => {
    const dir = defaultDevMailboxDir();
    const root = path.dirname(dir);
    expect(path.basename(dir)).toBe(DEV_MAILBOX_DIR_NAME);
    expect(existsSync(path.join(root, 'package.json'))).toBe(true);
    expect(existsSync(path.join(root, 'server', 'package.json'))).toBe(true);
    expect(readFileSync(path.join(root, '.gitignore'), 'utf8')).toContain(
      `${DEV_MAILBOX_DIR_NAME}/`,
    );
    expect(readFileSync(path.join(root, '.prettierignore'), 'utf8')).toContain(
      DEV_MAILBOX_DIR_NAME,
    );
  });
});
