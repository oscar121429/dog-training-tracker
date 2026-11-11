import {
  PET_PHOTO_MESSAGES,
  apiErrorResponseSchema,
  petPhotoUploadResponseSchema,
} from '@dog-training/shared';

// Cliente de la fotografía de una mascota. La subida es BINARIA (el JPEG ya recortado, no JSON ni base64);
// el usuario sale de la sesión (cookie) y la petición lleva el token CSRF. Admite cancelación con un
// AbortSignal. Cada resultado es tipado y los mensajes son propios (nunca el texto del servidor).

export type PhotoOutcome =
  | { kind: 'ok'; photoUrl: string | null }
  // Sin sesión válida (401) o token CSRF que ya no corresponde (403).
  | { kind: 'unauthenticated' }
  // La mascota ya no existe o no es de esta persona.
  | { kind: 'not_found' }
  // El servidor rechazó la imagen (formato, tamaño, dimensiones): mensaje comprensible.
  | { kind: 'invalid'; message: string }
  | { kind: 'aborted' }
  | { kind: 'error' };

const photoPath = (petId: string): string => `/api/pets/${encodeURIComponent(petId)}/photo`;

export const uploadPetPhoto = async (
  csrfToken: string,
  petId: string,
  photo: Blob,
  signal?: AbortSignal,
): Promise<PhotoOutcome> => {
  try {
    const response = await fetch(photoPath(petId), {
      method: 'PUT',
      headers: { 'Content-Type': photo.type || 'image/jpeg', 'X-CSRF-Token': csrfToken },
      body: photo,
      credentials: 'same-origin',
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.status === 401 || response.status === 403) return { kind: 'unauthenticated' };
    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 413) return { kind: 'invalid', message: PET_PHOTO_MESSAGES.too_large };
    if (response.status === 400 || response.status === 415) {
      const body: unknown = await response.json().catch(() => null);
      const parsed = apiErrorResponseSchema.safeParse(body);
      // Solo se muestra el mensaje del servidor si es el de una imagen no válida (texto propio, seguro).
      return parsed.success && parsed.data.error.code === 'INVALID_IMAGE'
        ? { kind: 'invalid', message: parsed.data.error.message }
        : { kind: 'invalid', message: PET_PHOTO_MESSAGES.unsupported_type };
    }
    if (!response.ok) return { kind: 'error' };
    const parsed = petPhotoUploadResponseSchema.safeParse(await response.json().catch(() => null));
    return parsed.success ? { kind: 'ok', photoUrl: parsed.data.photoUrl } : { kind: 'error' };
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError'
      ? { kind: 'aborted' }
      : { kind: 'error' };
  }
};

// Eliminar una fotografía que ya no existe cuenta como éxito (el resultado deseado ya es el actual).
export const deletePetPhoto = async (
  csrfToken: string,
  petId: string,
  signal?: AbortSignal,
): Promise<PhotoOutcome> => {
  try {
    const response = await fetch(photoPath(petId), {
      method: 'DELETE',
      headers: { 'X-CSRF-Token': csrfToken },
      credentials: 'same-origin',
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.status === 401 || response.status === 403) return { kind: 'unauthenticated' };
    if (response.status === 204 || response.status === 404) return { kind: 'ok', photoUrl: null };
    return { kind: 'error' };
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError'
      ? { kind: 'aborted' }
      : { kind: 'error' };
  }
};
