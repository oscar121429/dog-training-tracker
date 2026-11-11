import type { ReactNode } from 'react';
import { BrandMark } from './BrandLogo';
import { Icon, type IconName } from './icons';

// Tarjeta de las pantallas de acceso (inicio de sesión, registro y verificación del correo): columna
// centrada y estrecha, tarjeta blanca con borde suave, cabecera con el símbolo de la marca (el espacio del
// logotipo definitivo: ver BrandLogo.tsx) o un icono de estado, título (el `h1`), descripción opcional y,
// bajo la tarjeta, un pie con el enlace a la pantalla hermana.

type Tone = 'success' | 'danger' | 'info';

const tones: Record<Tone, string> = {
  success: 'bg-brand-100 text-brand-800',
  danger: 'bg-red-50 text-red-800',
  info: 'bg-brand-50 text-brand-700',
};

export interface AuthCardProps {
  title: ReactNode;
  description?: ReactNode;
  // Icono de estado (verificación del correo). Sin él se muestra el símbolo de la marca.
  icon?: IconName;
  tone?: Tone;
  children: ReactNode;
  footer?: ReactNode;
}

export const AuthCard = ({
  title,
  description,
  icon,
  tone = 'info',
  children,
  footer,
}: AuthCardProps) => (
  <div className="mx-auto w-full max-w-md">
    <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm sm:p-8">
      <div className="flex flex-col items-center text-center">
        {icon ? (
          <span
            data-testid="auth-icon"
            className={`grid size-14 place-items-center rounded-2xl ${tones[tone]}`}
          >
            <Icon name={icon} className="size-7" />
          </span>
        ) : (
          <BrandMark size="lg" />
        )}
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-2 text-ink-muted">{description}</p>}
      </div>
      <div className="mt-6">{children}</div>
    </div>
    {footer && <p className="mt-6 text-center text-sm text-ink-muted">{footer}</p>}
  </div>
);
