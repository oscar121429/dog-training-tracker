// Política de la verificación de correo: única fuente de las constantes.
//
// La caducidad de un token la fija PostgreSQL (now() + este plazo) al crearlo y la comprueba al
// consumirlo con el mismo reloj; el servidor no usa la hora de Node para decidir la validez.

// Un enlace de verificación caduca a las 24 horas y solo puede usarse una vez.
export const VERIFICATION_TOKEN_TTL_HOURS = 24;
export const VERIFICATION_TOKEN_TTL_SECONDS = VERIFICATION_TOKEN_TTL_HOURS * 60 * 60;

// Enfriamiento entre correos de verificación de un mismo usuario: una solicitud de reenvío hecha
// antes de este plazo desde el último token creado se ignora en silencio (la respuesta HTTP es la
// misma). Evita que se use el reenvío para inundar de correos la bandeja de una persona, aunque el
// ataque venga desde muchas IP distintas.
export const VERIFICATION_RESEND_COOLDOWN_SECONDS = 60;
