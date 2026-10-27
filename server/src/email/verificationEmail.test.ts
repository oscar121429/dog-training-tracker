import { describe, expect, it } from 'vitest';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  VERIFICATION_BUTTON_TEXT,
  VERIFICATION_EMAIL_SUBJECT,
  buildVerificationUrl,
  renderVerificationEmail,
} from './verificationEmail.js';

const TOKEN = 'A'.repeat(43);
const URL_ = buildVerificationUrl('https://app.example.com', TOKEN);

describe('buildVerificationUrl', () => {
  it('apunta a la página /verify-email del cliente con el token en el FRAGMENTO', () => {
    expect(URL_).toBe(`https://app.example.com/verify-email#token=${TOKEN}`);
    const parsed = new URL(URL_);
    // El fragmento no se envía al servidor ni en Referer: el token no queda en ningún log de acceso.
    expect(parsed.search).toBe('');
    expect(parsed.hash).toBe(`#token=${TOKEN}`);
  });

  it('funciona con el origen de desarrollo', () => {
    expect(buildVerificationUrl('http://localhost:5173', TOKEN)).toBe(
      `http://localhost:5173/verify-email#token=${TOKEN}`,
    );
  });
});

describe('renderVerificationEmail: contenido', () => {
  const email = renderVerificationEmail({ verifyUrl: URL_, ttlHours: 24 });

  it('asunto, marca y frase', () => {
    expect(email.subject).toBe(VERIFICATION_EMAIL_SUBJECT);
    expect(BRAND_NAME).toBe('Evolución Canina');
    expect(BRAND_TAGLINE).toBe('Cada día, un paso más juntos');
    expect(email.html).toContain('Evolución Canina');
    expect(email.html).toContain('Cada día, un paso más juntos');
  });

  it('texto principal acordado', () => {
    for (const body of [email.html, email.text]) {
      expect(body).toContain('¡Bienvenido a Evolución Canina!');
      expect(body).toContain(
        'Gracias por registrarte. Estamos encantados de acompañarte en el seguimiento del aprendizaje y progreso de tu perro.',
      );
      expect(body).toContain(
        'Para activar tu cuenta, confirma que tu dirección de correo electrónico te pertenece',
      );
    }
  });

  it('botón destacado con el enlace y enlace alternativo en texto', () => {
    expect(VERIFICATION_BUTTON_TEXT).toBe('Verificar mi correo electrónico');
    expect(email.html).toContain(`>Verificar mi correo electrónico</a>`);
    // El enlace aparece en el botón y como texto alternativo (href y texto visible).
    expect(email.html.split(URL_).length - 1).toBeGreaterThanOrEqual(3);
    expect(email.html).toContain(`href="${URL_}"`);
    expect(email.html).toContain('copia y pega este enlace');
    expect(email.text).toContain(URL_);
  });

  it('avisa de que caduca en 24 horas y de que solo se puede usar una vez', () => {
    for (const body of [email.html, email.text]) {
      expect(body).toContain('caduca en 24 horas');
      expect(body).toContain('solo puede utilizarse una vez');
    }
  });

  it('indica qué hacer si no se solicitó el registro', () => {
    for (const body of [email.html, email.text]) {
      expect(body).toContain('Si no has solicitado este registro');
      expect(body).toContain('puedes ignorar este mensaje');
    }
  });

  it('pie discreto', () => {
    expect(email.html).toContain('Mensaje automático');
    expect(email.text).toContain('Mensaje automático');
  });

  it('el número de horas sale del parámetro (debe coincidir con la caducidad real)', () => {
    const other = renderVerificationEmail({ verifyUrl: URL_, ttlHours: 48 });
    expect(other.html).toContain('caduca en 48 horas');
    expect(other.text).toContain('caduca en 48 horas');
  });

  it('no incluye saludo con nombre inventado (no hay nombre de usuario)', () => {
    expect(email.html).not.toMatch(/Hola,? [A-ZÁÉÍÓÚ]/);
    expect(email.text).not.toMatch(/Hola,? [A-ZÁÉÍÓÚ]/);
  });
});

describe('renderVerificationEmail: compatibilidad con clientes de correo', () => {
  const email = renderVerificationEmail({ verifyUrl: URL_, ttlHours: 24 });

  it('documento HTML completo en español, con viewport para móviles', () => {
    expect(email.html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(email.html).toContain('<html lang="es"');
    expect(email.html).toContain('<meta charset="utf-8">');
    expect(email.html).toContain('name="viewport"');
  });

  it('maquetación con tablas, anchura fluida de hasta 600 px y estilos en línea', () => {
    expect(email.html).toContain('role="presentation"');
    expect(email.html).toContain('max-width:600px');
    expect(email.html).toContain('width:100%');
    expect(email.html).toContain('style="');
    // Los clientes de correo tratan mal el CSS avanzado: nada de variables, flex, grid ni @media.
    for (const unsupported of [
      'var(--',
      'display:flex',
      'display:grid',
      '@media',
      '@import',
      '<link ',
    ]) {
      expect(email.html).not.toContain(unsupported);
    }
  });

  it('paleta azul marino y blanco', () => {
    expect(email.html).toContain('#14284b');
    expect(email.html).toContain('#ffffff');
  });

  it('sin JavaScript, formularios ni contenido activo', () => {
    for (const forbidden of [
      '<script',
      'javascript:',
      'onclick',
      'onerror',
      '<iframe',
      '<form',
      '<object',
    ]) {
      expect(email.html.toLowerCase()).not.toContain(forbidden);
    }
  });

  it('sin logotipo configurado no carga ninguna imagen: la cabecera es el nombre de la marca', () => {
    expect(email.html).not.toContain('<img');
    expect(email.html).not.toMatch(/src=/);
  });

  it('con logotipo https configurado incluye una única imagen con texto alternativo y anchura fija', () => {
    const withLogo = renderVerificationEmail({
      verifyUrl: URL_,
      logoUrl: 'https://cdn.example.com/logo.png',
      ttlHours: 24,
    });
    expect(withLogo.html.match(/<img /g)).toHaveLength(1);
    expect(withLogo.html).toContain('src="https://cdn.example.com/logo.png"');
    expect(withLogo.html).toContain('alt="Evolución Canina"');
    expect(withLogo.html).toContain('width="180"');
  });

  it('nunca contiene rutas locales del proyecto ni de Windows', () => {
    for (const body of [email.html, email.text]) {
      expect(body).not.toMatch(/[A-Za-z]:\\/);
      expect(body).not.toContain('file://');
      expect(body).not.toContain('Evolucion-Canina');
      expect(body).not.toContain('node_modules');
    }
  });

  it('la versión de texto no contiene etiquetas HTML', () => {
    expect(email.text).not.toMatch(/<[a-z][^>]*>/i);
    expect(email.text.endsWith('\n')).toBe(true);
  });
});

describe('renderVerificationEmail: seguridad', () => {
  it('escapa el HTML de las URL (no se puede inyectar marcado)', () => {
    const hostile = 'https://app.example.com/verify-email#token="><script>alert(1)</script>';
    const email = renderVerificationEmail({ verifyUrl: hostile, ttlHours: 24 });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).toContain('&quot;');
  });

  it('rechaza esquemas que no sean http(s) (javascript:, data:, file:)', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,hola',
      'file:///etc/passwd',
      'no es una url',
    ]) {
      expect(() => renderVerificationEmail({ verifyUrl: url, ttlHours: 24 })).toThrow();
    }
    expect(() =>
      renderVerificationEmail({ verifyUrl: URL_, logoUrl: 'javascript:alert(1)', ttlHours: 24 }),
    ).toThrow();
  });
});
