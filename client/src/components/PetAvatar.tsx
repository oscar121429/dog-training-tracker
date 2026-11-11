import { useState } from 'react';
import { Icon } from './icons';

// Imagen de una mascota: punto único para mostrar su fotografía (`photoUrl`, que viene de `Pet.photoUrl`).
//  - Con fotografía: mientras carga se ve un marcador animado (sin animación con `prefers-reduced-motion`)
//    y la imagen aparece al terminar.
//  - Sin fotografía, o si la imagen falla al cargar: la huella o la inicial del nombre.
//
// Es decorativa por defecto (`alt` vacío): el nombre de la mascota suele estar al lado. Si el avatar va
// solo, pasa `alt` con el nombre.

export type PetAvatarSize = 'sm' | 'md' | 'lg' | 'xl';

const sizes: Record<PetAvatarSize, { box: string; icon: string; text: string }> = {
  sm: { box: 'size-8 rounded-lg', icon: 'size-4', text: 'text-sm' },
  md: { box: 'size-12 rounded-xl', icon: 'size-6', text: 'text-lg' },
  lg: { box: 'size-16 rounded-2xl', icon: 'size-8', text: 'text-2xl' },
  xl: { box: 'size-24 rounded-2xl', icon: 'size-12', text: 'text-4xl' },
};

export interface PetAvatarProps {
  name: string;
  photoUrl?: string | null | undefined;
  size?: PetAvatarSize;
  // Qué mostrar sin fotografía: la huella (por defecto) o la inicial del nombre.
  fallback?: 'paw' | 'initial';
  // Texto alternativo de la fotografía; vacío = decorativa.
  alt?: string;
  className?: string;
}

export const initialOf = (name: string): string =>
  Array.from(name.trim())[0]?.toLocaleUpperCase('es') ?? '';

export const PetAvatar = ({
  name,
  photoUrl,
  size = 'md',
  fallback = 'paw',
  alt = '',
  className = '',
}: PetAvatarProps) => {
  // Una URL que falla se recuerda para no volver a intentarla; si cambia la URL se vuelve a probar.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  // Última URL cargada del todo: si cambia la URL, vuelve a verse el marcador de carga.
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const { box, icon, text } = sizes[size];
  const showPhoto = typeof photoUrl === 'string' && photoUrl !== '' && photoUrl !== failedUrl;
  const initial = initialOf(name);

  return (
    <span
      className={`inline-grid shrink-0 place-items-center overflow-hidden ${box} ${
        showPhoto
          ? `bg-slate-100 ${loadedUrl === photoUrl ? '' : 'animate-pulse motion-reduce:animate-none'}`
          : 'bg-brand-50 text-brand-700'
      } ${className}`.trim()}
      data-photo={showPhoto ? (loadedUrl === photoUrl ? 'loaded' : 'loading') : undefined}
    >
      {showPhoto ? (
        <img
          src={photoUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          className={`size-full object-cover transition-opacity ${
            loadedUrl === photoUrl ? 'opacity-100' : 'opacity-0'
          }`}
          ref={(element) => {
            // Imagen ya en caché: puede estar completa antes de que React asigne `onLoad`.
            if (element?.complete && element.naturalWidth > 0) setLoadedUrl(photoUrl);
          }}
          onLoad={() => setLoadedUrl(photoUrl)}
          onError={() => setFailedUrl(photoUrl)}
        />
      ) : fallback === 'initial' && initial !== '' ? (
        <span aria-hidden="true" className={`${text} font-semibold`}>
          {initial}
        </span>
      ) : (
        <Icon name="paw" className={icon} />
      )}
    </span>
  );
};
