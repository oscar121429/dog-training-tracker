// Correo de verificación de Evolución Canina: HTML compatible con clientes de correo habituales
// (maquetación con tablas, estilos en línea, sin JavaScript ni CSS avanzado) y versión de texto plano.

export const BRAND_NAME = 'Evolución Canina';
export const BRAND_TAGLINE = 'Cada día, un paso más juntos';
export const VERIFICATION_EMAIL_SUBJECT = 'Verifica tu correo electrónico en Evolución Canina';
export const VERIFICATION_BUTTON_TEXT = 'Verificar mi correo electrónico';

// Azul marino y blanco, con un fondo claro.
const NAVY = '#14284b';
const NAVY_SOFT = '#dce4f2';
const PAGE_BACKGROUND = '#f3f6fb';
const TEXT = '#1f2a3d';
const MUTED = '#5b6678';
const FONT = "Arial, 'Helvetica Neue', Helvetica, sans-serif";

export interface VerificationEmailParams {
  // Enlace completo de verificación (véase buildVerificationUrl).
  verifyUrl: string;
  // URL pública https del logotipo (EMAIL_LOGO_URL). Si no se configura, la cabecera muestra el
  // nombre de la marca como texto: no se usan imágenes locales ni inventadas.
  logoUrl?: string | undefined;
  // Horas de validez del enlace (debe coincidir con la caducidad real del token).
  ttlHours: number;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

// El token va en el FRAGMENTO de la URL (#token=...): el navegador no lo envía al servidor ni lo
// incluye en la cabecera Referer, y no queda en los logs de acceso. La página /verify-email del
// cliente lo lee y pide una confirmación explícita (POST), de modo que abrir o escanear el enlace
// (antivirus, previsualizadores) no consume el token.
export const buildVerificationUrl = (appOrigin: string, token: string): string =>
  `${appOrigin}/verify-email#token=${token}`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const assertHttpUrl = (value: string, name: string): void => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} no es una URL válida`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${name} debe ser http(s)`);
  }
};

export const renderVerificationEmail = ({
  verifyUrl,
  logoUrl,
  ttlHours,
}: VerificationEmailParams): RenderedEmail => {
  assertHttpUrl(verifyUrl, 'verifyUrl');
  if (logoUrl !== undefined) assertHttpUrl(logoUrl, 'logoUrl');

  const url = escapeHtml(verifyUrl);
  const brand = escapeHtml(BRAND_NAME);
  const tagline = escapeHtml(BRAND_TAGLINE);
  const hours = String(ttlHours);

  const header =
    logoUrl === undefined
      ? `<div style="font-family:${FONT};font-size:26px;font-weight:bold;color:#ffffff;line-height:1.2;">${brand}</div>`
      : `<img src="${escapeHtml(logoUrl)}" alt="${brand}" width="180" style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;max-width:180px;height:auto;">`;

  const html = `<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<title>${escapeHtml(VERIFICATION_EMAIL_SUBJECT)}</title>
</head>
<body style="margin:0;padding:0;background-color:${PAGE_BACKGROUND};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAGE_BACKGROUND};font-size:1px;line-height:1px;">Confirma tu correo para activar tu cuenta en ${brand}.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${PAGE_BACKGROUND};">
<tr>
<td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:8px;">
<tr>
<td align="center" bgcolor="${NAVY}" style="background-color:${NAVY};border-radius:8px 8px 0 0;padding:28px 24px 22px 24px;">
${header}
<div style="font-family:${FONT};font-size:14px;color:${NAVY_SOFT};margin-top:10px;line-height:1.4;">${tagline}</div>
</td>
</tr>
<tr>
<td style="padding:32px 32px 8px 32px;font-family:${FONT};color:${TEXT};">
<h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;color:${NAVY};font-family:${FONT};">¡Bienvenido a ${brand}!</h1>
<p style="margin:0 0 16px 0;font-size:16px;line-height:1.6;">Gracias por registrarte. Estamos encantados de acompañarte en el seguimiento del aprendizaje y progreso de tu perro.</p>
<p style="margin:0 0 24px 0;font-size:16px;line-height:1.6;">Para activar tu cuenta, confirma que tu dirección de correo electrónico te pertenece haciendo clic en el siguiente botón.</p>
</td>
</tr>
<tr>
<td align="center" style="padding:0 32px 24px 32px;">
<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;">
<tr>
<td align="center" bgcolor="${NAVY}" style="background-color:${NAVY};border-radius:6px;">
<a href="${url}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px;background-color:${NAVY};">${escapeHtml(VERIFICATION_BUTTON_TEXT)}</a>
</td>
</tr>
</table>
</td>
</tr>
<tr>
<td style="padding:0 32px 8px 32px;font-family:${FONT};color:${TEXT};">
<p style="margin:0 0 8px 0;font-size:14px;line-height:1.5;color:${MUTED};">Si el botón no funciona, copia y pega este enlace en tu navegador:</p>
<p style="margin:0 0 24px 0;font-size:14px;line-height:1.5;word-break:break-all;"><a href="${url}" target="_blank" rel="noopener noreferrer" style="color:${NAVY};text-decoration:underline;">${url}</a></p>
<p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:${TEXT};"><strong>Este enlace caduca en ${hours} horas y solo puede utilizarse una vez.</strong></p>
<p style="margin:0 0 24px 0;font-size:14px;line-height:1.6;color:${MUTED};">Si no has solicitado este registro, puedes ignorar este mensaje: no se activará ninguna cuenta y no necesitas hacer nada más.</p>
</td>
</tr>
<tr>
<td align="center" style="padding:20px 32px 28px 32px;border-top:1px solid ${NAVY_SOFT};font-family:${FONT};">
<p style="margin:0 0 4px 0;font-size:13px;line-height:1.5;color:${NAVY};font-weight:bold;">${brand}</p>
<p style="margin:0;font-size:12px;line-height:1.5;color:${MUTED};">${tagline}</p>
<p style="margin:12px 0 0 0;font-size:12px;line-height:1.5;color:${MUTED};">Mensaje automático: por favor, no respondas a este correo.</p>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>
`;

  const text = [
    `¡Bienvenido a ${BRAND_NAME}!`,
    '',
    'Gracias por registrarte. Estamos encantados de acompañarte en el seguimiento del aprendizaje y progreso de tu perro.',
    '',
    'Para activar tu cuenta, confirma que tu dirección de correo electrónico te pertenece abriendo este enlace:',
    '',
    verifyUrl,
    '',
    `Este enlace caduca en ${hours} horas y solo puede utilizarse una vez.`,
    '',
    'Si no has solicitado este registro, puedes ignorar este mensaje: no se activará ninguna cuenta y no necesitas hacer nada más.',
    '',
    '--',
    BRAND_NAME,
    BRAND_TAGLINE,
    'Mensaje automático: por favor, no respondas a este correo.',
    '',
  ].join('\n');

  return { subject: VERIFICATION_EMAIL_SUBJECT, html, text };
};
