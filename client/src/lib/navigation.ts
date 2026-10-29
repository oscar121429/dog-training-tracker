// Contexto de origen al abrir una sesión (ver o editar) desde la ficha de una mascota o de un ejercicio:
// el enlace lleva en `location.state` la ruta a la que volver. Es solo una ayuda de navegación (se pierde
// al recargar la página, y entonces se vuelve al historial). Se acepta únicamente una ruta interna de la
// zona privada, nunca una dirección externa.

export interface OriginState {
  from: string;
}

const INTERNAL_PATH = /^\/app\/[A-Za-z0-9_/-]*$/;

export const originState = (from: string | undefined): OriginState | undefined =>
  from === undefined ? undefined : { from };

// Ruta de origen válida guardada en el estado de navegación, o undefined.
export const originFrom = (state: unknown): string | undefined => {
  if (typeof state !== 'object' || state === null) return undefined;
  const from = (state as { from?: unknown }).from;
  return typeof from === 'string' && INTERNAL_PATH.test(from) && !from.includes('//')
    ? from
    : undefined;
};
