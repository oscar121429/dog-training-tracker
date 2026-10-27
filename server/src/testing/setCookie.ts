// Utilidades de prueba para inspeccionar cabeceras Set-Cookie reales (no se incluyen en el build).

export interface ParsedSetCookie {
  name: string;
  value: string;
  // Atributos en minúsculas: true para los booleanos (httponly, secure) y el texto para el resto.
  attributes: Record<string, string | true>;
}

export const parseSetCookie = (header: string): ParsedSetCookie => {
  const [pair = '', ...rest] = header.split(';').map((part) => part.trim());
  const separator = pair.indexOf('=');
  const attributes: Record<string, string | true> = {};
  for (const part of rest) {
    const index = part.indexOf('=');
    if (index === -1) attributes[part.toLowerCase()] = true;
    else attributes[part.slice(0, index).toLowerCase()] = part.slice(index + 1);
  }
  return {
    name: pair.slice(0, separator),
    value: decodeURIComponent(pair.slice(separator + 1)),
    attributes,
  };
};

// Supertest entrega set-cookie como string[] (o undefined si no hay ninguna).
export const getSetCookies = (headers: Record<string, unknown>): ParsedSetCookie[] => {
  const raw = headers['set-cookie'];
  if (raw === undefined) return [];
  return (Array.isArray(raw) ? (raw as string[]) : [String(raw)]).map(parseSetCookie);
};
