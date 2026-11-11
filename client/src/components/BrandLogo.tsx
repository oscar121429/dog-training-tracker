import { Icon } from './icons';

// ESPACIO RESERVADO PARA EL LOGOTIPO DEFINITIVO. Todas las apariciones de la marca (barra lateral, cabecera
// móvil, páginas públicas, inicio de sesión y registro) pasan por `BrandMark` y `BrandLogo`: cuando exista
// el logotipo real basta con sustituir el interior de estos dos componentes (p. ej. por un `<img>` o un
// SVG) y se actualiza toda la aplicación. Hoy es un símbolo PROVISIONAL: el icono de huella sobre un
// cuadrado de los colores de marca. No es el logotipo definitivo.

// Símbolo. `onDark`: sobre fondo verde oscuro (barra lateral) se invierten los colores.
export const BrandMark = ({
  onDark = false,
  size = 'md',
}: {
  onDark?: boolean;
  size?: 'md' | 'lg';
}) => (
  <span
    data-brand-mark=""
    className={`grid shrink-0 place-items-center ${
      size === 'lg' ? 'size-14 rounded-2xl' : 'size-9 rounded-xl'
    } ${onDark ? 'bg-brand-100 text-brand-900' : 'bg-brand-800 text-white'}`}
  >
    <Icon name="paw" className={size === 'lg' ? 'size-7' : 'size-5'} />
  </span>
);

// Símbolo y nombre, en una línea. En pantallas estrechas (< sm) el nombre se oculta a la vista pero sigue
// disponible para los lectores de pantalla, para que la cabecera pública quepa junto a sus botones.
export const BrandLogo = ({ onDark = false }: { onDark?: boolean }) => (
  <span className="inline-flex items-center gap-3">
    <BrandMark onDark={onDark} />
    <span
      className={`text-lg font-bold tracking-tight whitespace-nowrap max-sm:sr-only ${onDark ? 'text-white' : 'text-brand-900'}`}
    >
      Evolución Canina
    </span>
  </span>
);
