import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDisabledMailer } from './mailer.js';
import { createResendMailer, type ResendClientLike } from './resendMailer.js';

const API_KEY = 're_clave_de_prueba_nada_real_1234567890';
const FROM = 'Evolución Canina <hola@example.com>';
const message = {
  to: 'ana@example.com',
  subject: 'Asunto de prueba',
  html: '<p>Hola</p>',
  text: 'Hola',
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createDisabledMailer', () => {
  it('no envía nada y no hace ninguna llamada de red', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await createDisabledMailer().send(message);

    expect(result).toEqual({ ok: false, reason: 'not_configured' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('createResendMailer con un cliente simulado', () => {
  const fakeClient = (
    send: ResendClientLike['emails']['send'],
  ): { client: ResendClientLike; send: ReturnType<typeof vi.fn> } => {
    const spy = vi.fn(send);
    return { client: { emails: { send: spy } }, send: spy };
  };

  it('envía con el remitente configurado y devuelve ok', async () => {
    const { client, send } = fakeClient(async () => ({ data: { id: 'abc' }, error: null }));

    const result = await createResendMailer({ apiKey: API_KEY, from: FROM, client }).send(message);

    expect(result).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    const [payload, options] = send.mock.calls[0] ?? [];
    expect(payload).toEqual({
      from: FROM,
      to: ['ana@example.com'],
      subject: 'Asunto de prueba',
      html: '<p>Hola</p>',
      text: 'Hola',
    });
    expect(options?.signal).toBeInstanceOf(AbortSignal);
  });

  it('un error del proveedor se devuelve como valor con solo un código, sin su mensaje', async () => {
    const { client } = fakeClient(async () => ({
      data: null,
      error: { name: 'validation_error', message: 'Dirección inválida: ana@example.com' } as {
        name: string;
      },
    }));

    const result = await createResendMailer({ apiKey: API_KEY, from: FROM, client }).send(message);

    expect(result).toEqual({ ok: false, reason: 'provider_error', errorCode: 'validation_error' });
    expect(JSON.stringify(result)).not.toContain('ana@example.com');
  });

  it('un código de error raro se sustituye por "unknown"', async () => {
    const { client } = fakeClient(async () => ({
      data: null,
      error: { name: 'texto con espacios y datos personales' },
    }));
    const result = await createResendMailer({ apiKey: API_KEY, from: FROM, client }).send(message);
    expect(result).toEqual({ ok: false, reason: 'provider_error', errorCode: 'unknown' });
  });

  it('una excepción (caída de red) nunca se propaga ni expone su mensaje', async () => {
    const { client } = fakeClient(async () => {
      throw new Error(`fallo con ${API_KEY} y ana@example.com`);
    });

    const result = await createResendMailer({ apiKey: API_KEY, from: FROM, client }).send(message);

    expect(result).toEqual({ ok: false, reason: 'provider_error', errorCode: 'exception' });
    expect(JSON.stringify(result)).not.toContain(API_KEY);
    expect(JSON.stringify(result)).not.toContain('ana@example.com');
  });

  it('aplica un tiempo límite: la señal se aborta pasado el plazo', async () => {
    let received: AbortSignal | undefined;
    const { client } = fakeClient(async (_payload, options) => {
      received = options?.signal;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return { data: { id: 'abc' }, error: null };
    });

    await createResendMailer({ apiKey: API_KEY, from: FROM, client, timeoutMs: 5 }).send(message);

    expect(received?.aborted).toBe(true);
  });
});

describe('createResendMailer con el SDK real de Resend y la red simulada (sin llamadas reales)', () => {
  const jsonResponse = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  it('envía una petición POST a la API de Resend con la clave en la cabecera y el contenido esperado', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse(200, { id: 'email-1' }));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await createResendMailer({ apiKey: API_KEY, from: FROM }).send(message);

    expect(result).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${API_KEY}`);
    expect(JSON.parse(String(init.body))).toMatchObject({
      from: FROM,
      to: ['ana@example.com'],
      subject: 'Asunto de prueba',
      html: '<p>Hola</p>',
      text: 'Hola',
    });
  });

  it('un error de la API (422) devuelve un código y el SDK NO imprime el cuerpo del error en la consola', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(422, {
          statusCode: 422,
          name: 'validation_error',
          message: 'La dirección ana@example.com no es válida',
        }),
      ),
    );

    const result = await createResendMailer({ apiKey: API_KEY, from: FROM }).send(message);

    expect(result).toEqual({ ok: false, reason: 'provider_error', errorCode: 'validation_error' });
    // Sin el silenciado del SDK, fuera de producción esto llamaría a console.error con el cuerpo.
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('ana@example.com');
  });

  it('una caída de red devuelve un error controlado, sin salida en consola ni la clave', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError(`fetch failed (${API_KEY})`);
      }),
    );

    const result = await createResendMailer({ apiKey: API_KEY, from: FROM }).send(message);

    expect(result.ok).toBe(false);
    expect(consoleError).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it('una respuesta de error que no es JSON también se controla', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })),
    );

    const result = await createResendMailer({ apiKey: API_KEY, from: FROM }).send(message);

    expect(result).toMatchObject({ ok: false, reason: 'provider_error' });
  });
});
