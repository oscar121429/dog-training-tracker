import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { backLinkClass } from './ui';

// Cabecera de página: enlace de vuelta opcional, título (el `h1` de la pantalla), descripción y hasta dos
// acciones. En móvil el título y las acciones se apilan y las acciones pueden pasar a otra línea; los
// títulos largos se parten en lugar de desbordar. Las acciones son elementos ya construidos (Button o
// ButtonLink): la principal va la última (a la derecha en escritorio).

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  primaryAction?: ReactNode;
  secondaryAction?: ReactNode;
  back?: { to: string; label: string };
  // Para enlazar el título con `aria-labelledby` desde la sección principal, si hace falta.
  titleId?: string;
}

export const PageHeader = ({
  title,
  description,
  primaryAction,
  secondaryAction,
  back,
  titleId,
}: PageHeaderProps) => (
  <header className="space-y-3">
    {back && (
      <Link to={back.to} className={backLinkClass}>
        <span aria-hidden="true">←</span>
        {back.label}
      </Link>
    )}
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1
          id={titleId}
          className="text-2xl font-bold tracking-tight break-words text-ink sm:text-3xl"
        >
          {title}
        </h1>
        {description && <p className="mt-1 max-w-2xl text-ink-muted">{description}</p>}
      </div>
      {(secondaryAction || primaryAction) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2" data-testid="page-actions">
          {secondaryAction}
          {primaryAction}
        </div>
      )}
    </div>
  </header>
);
