import logoUrl from '../assets/brand/logo-256.png';
import logoLightUrl from '../assets/brand/logo-light-256.png';

// Punto único de la marca. Todas las apariciones del logotipo (barra lateral, cabecera móvil, páginas
// públicas, inicio de sesión y registro) pasan por `BrandMark` y `BrandLogo`.
//
// El logotipo es la ilustración definitiva (solo símbolo, sin texto), con fondo transparente. Se parte de
// `docs/brand/logo-transparent-original.png` (trazo negro con canal alfa); los PNG de `assets/brand` son
// ese mismo dibujo recortado y reescalado, sin cambiar su diseño:
//  - `logo-256.png`: el original, con el trazo negro, para fondos claros.
//  - `logo-light-256.png`: la misma imagen y el mismo canal alfa, solo con el trazo en `brand-100`
//    (#d9eee3), para el fondo verde oscuro de la barra lateral (`onDark`). Sin recuadro ni fondo añadido.

// Símbolo. Es decorativo (`alt=""`): el nombre de la aplicación lo aporta el texto o el `aria-label` del
// enlace que lo envuelve. Sobre fondo oscuro es algo mayor (44 px frente a 40 px): el trazo claro sobre
// verde se lee con menos contraste que el negro sobre blanco.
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
      size === 'lg' ? 'size-20' : onDark ? 'size-11' : 'size-10'
    }`}
  >
    <img
      src={onDark ? logoLightUrl : logoUrl}
      alt=""
      aria-hidden="true"
      width={256}
      height={256}
      draggable={false}
      className="size-full object-contain select-none"
    />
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
