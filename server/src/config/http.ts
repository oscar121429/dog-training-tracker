// Configuración HTTP derivada de la configuración validada. Es una función pura: no lee el entorno.

export const SESSION_COOKIE_NAME_DEV = 'dogapp_sid';
// El prefijo __Host- exige Secure, Path=/ y ausencia de Domain; el navegador rechaza la cookie si
// alguna condición falla.
export const SESSION_COOKIE_NAME_SECURE = '__Host-dogapp_sid';

export interface HttpConfig {
  // Origen exacto de la web (APP_ORIGIN): el único aceptado en la cabecera Origin.
  appOrigin: string;
  sessionCookie: {
    name: string;
    // true cuando la web se sirve por HTTPS (en producción es obligatorio, lo valida env.ts).
    secure: boolean;
  };
}

export const buildHttpConfig = (env: { APP_ORIGIN: string }): HttpConfig => {
  const secure = env.APP_ORIGIN.startsWith('https://');
  return {
    appOrigin: env.APP_ORIGIN,
    sessionCookie: {
      name: secure ? SESSION_COOKIE_NAME_SECURE : SESSION_COOKIE_NAME_DEV,
      secure,
    },
  };
};
