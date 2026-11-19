// Configuración HTTP derivada de la configuración validada. Es una función pura: no lee el entorno.

export const SESSION_COOKIE_NAME_DEV = 'dogapp_sid';
// El prefijo __Host- exige Secure, Path=/ y ausencia de Domain; el navegador rechaza la cookie si
// alguna condición falla.
export const SESSION_COOKIE_NAME_SECURE = '__Host-dogapp_sid';

export interface HttpConfig {
  // Origen exacto de la web (APP_ORIGIN): el único aceptado en la cabecera Origin.
  appOrigin: string;
  // Saltos de proxy en los que Express confía para req.ip (false = ninguno, el valor seguro por
  // defecto). Debe coincidir con la infraestructura real: de más, el cliente puede falsificar su IP.
  trustProxy: false | number;
  // Si se admiten cuentas nuevas (REGISTRATION_OPEN=true). Cerrado por defecto: solo se abre desde la
  // configuración del entorno, nunca desde la API.
  registrationOpen: boolean;
  sessionCookie: {
    name: string;
    // true cuando la web se sirve por HTTPS (en producción es obligatorio, lo valida env.ts).
    secure: boolean;
  };
}

export const buildHttpConfig = (env: {
  APP_ORIGIN: string;
  TRUST_PROXY?: false | number;
  REGISTRATION_OPEN?: boolean;
}): HttpConfig => {
  const secure = env.APP_ORIGIN.startsWith('https://');
  return {
    appOrigin: env.APP_ORIGIN,
    trustProxy: env.TRUST_PROXY ?? false,
    registrationOpen: env.REGISTRATION_OPEN ?? false,
    sessionCookie: {
      name: secure ? SESSION_COOKIE_NAME_SECURE : SESSION_COOKIE_NAME_DEV,
      secure,
    },
  };
};
