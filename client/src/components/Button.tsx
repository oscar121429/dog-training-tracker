import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { buttonBaseClass, buttonPrimaryTone, buttonSecondaryTone, buttonSizeClasses } from './ui';

// Botón del sistema visual. Cuatro variantes y dos tamaños; `buttonClass` y `secondaryButtonClass` (ui.tsx)
// son exactamente `primary` y `secondary` de tamaño `md`, así que los usos actuales siguen igual.
//
//  - primary: acción principal de la pantalla (verde de marca).
//  - secondary: acciones secundarias (borde y fondo claro).
//  - ghost: acciones discretas (sin borde ni fondo hasta el hover).
//  - danger: acciones destructivas (rojo; blanco sobre red-700 6,5:1).
//  - dangerOutline: el primer paso de una acción destructiva, antes de confirmarla.
//
// `loading` deshabilita el botón, lo marca con `aria-busy` y muestra un indicador (sin animación con
// `prefers-reduced-motion`). El texto del botón se mantiene (o `loadingLabel` si se indica): así el ancho
// no salta y el lector de pantalla sigue leyendo la acción.

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerOutline';
export type ButtonSize = keyof typeof buttonSizeClasses;

const tones: Record<ButtonVariant, string> = {
  primary: buttonPrimaryTone,
  secondary: buttonSecondaryTone,
  ghost: 'bg-transparent text-brand-800 hover:bg-brand-50',
  danger: 'bg-red-700 text-white hover:bg-red-800',
  // Acción destructiva que aún no está confirmada (p. ej. «Eliminar»): borde y texto rojos sobre fondo claro.
  dangerOutline: 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
};

// Clases de un botón: sirve también para dar aspecto de botón a un enlace.
export const buttonClasses = (
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
): string => `${buttonBaseClass} ${buttonSizeClasses[size]} ${tones[variant]}`;

const Spinner = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    focusable="false"
    className="size-4 animate-spin motion-reduce:animate-none"
    data-testid="button-spinner"
  >
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" className="opacity-25" />
    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  // Icono o elemento decorativo antes del texto.
  leading?: ReactNode;
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  CommonProps & {
    // React 19: la referencia llega como una propiedad más.
    ref?: Ref<HTMLButtonElement>;
    loading?: boolean;
    // Texto mientras `loading` (por defecto, el mismo).
    loadingLabel?: ReactNode;
  };

export const Button = ({
  variant = 'primary',
  size = 'md',
  leading,
  loading = false,
  loadingLabel,
  disabled,
  className,
  type = 'button',
  children,
  ...rest
}: ButtonProps) => (
  <button
    type={type}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    className={`${buttonClasses(variant, size)} gap-2 ${className ?? ''}`.trim()}
    {...rest}
  >
    {loading ? <Spinner /> : leading}
    {loading && loadingLabel !== undefined ? loadingLabel : children}
  </button>
);

export type ButtonLinkProps = Omit<LinkProps, 'className'> & CommonProps & { className?: string };

// Enlace de React Router con aspecto de botón.
export const ButtonLink = ({
  variant = 'primary',
  size = 'md',
  leading,
  className,
  children,
  ...rest
}: ButtonLinkProps) => (
  <Link className={`${buttonClasses(variant, size)} gap-2 ${className ?? ''}`.trim()} {...rest}>
    {leading}
    {children}
  </Link>
);
