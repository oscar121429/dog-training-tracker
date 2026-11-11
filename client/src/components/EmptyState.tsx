import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons';

// Estado vacío: icono opcional, título, descripción y una acción opcional.
//  - `card` (por defecto): tarjeta con borde discontinuo, para páginas enteras sin datos.
//  - `inline`: sin marco, para dentro de una tarjeta o un panel que ya lo tiene.
// `headingAs` permite adaptar el nivel del título a la página (por defecto `h2`; `h1` si es lo único que
// muestra la pantalla; `p` si no debe aparecer en el esquema de encabezados).

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  icon?: IconName;
  action?: ReactNode;
  variant?: 'card' | 'inline';
  headingAs?: 'h1' | 'h2' | 'h3' | 'p';
  titleId?: string;
}

export const EmptyState = ({
  title,
  description,
  icon,
  action,
  variant = 'card',
  headingAs: Heading = 'h2',
  titleId,
}: EmptyStateProps) => (
  <section
    aria-labelledby={titleId}
    className={`flex flex-col items-center text-center ${
      variant === 'card'
        ? 'rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-14'
        : 'px-4 py-10'
    }`}
  >
    {icon && (
      <span className="grid size-14 place-items-center rounded-full bg-brand-50 text-brand-700">
        <Icon name={icon} className="size-7" />
      </span>
    )}
    <Heading id={titleId} className={`${icon ? 'mt-4' : ''} text-lg font-semibold text-ink`.trim()}>
      {title}
    </Heading>
    {description && <p className="mt-1 max-w-sm text-sm text-ink-muted">{description}</p>}
    {action && <div className="mt-6">{action}</div>}
  </section>
);
