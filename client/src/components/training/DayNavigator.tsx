import { trainingDateRange } from '@dog-training/shared';
import { useState } from 'react';
import {
  canGoNext,
  canGoPrevious,
  nextDay,
  parseRouteDate,
  previousDay,
  todayInMadrid,
} from '../../lib/trainingDate';
import { secondaryButtonClass } from '../ui';

// Navegador de fechas de «Entrenar»: día anterior, día siguiente y «Hoy». Es solo de presentación: la
// fecha llega por props y cada cambio se comunica con `onChange`; no navega ni toca borradores (quien lo
// usa decide qué hacer con los cambios sin guardar antes de aceptar el cambio de día).
//  - «Hoy» y el intervalo (hoy y 30 días atrás) se calculan en Europe/Madrid con los helpers de
//    lib/trainingDate.ts, nunca con la zona horaria del navegador. `now` fija el instante de
//    referencia; si no se pasa, se toma el del montaje (la pantalla debe pasar uno actualizado si
//    permanece abierta más allá de la medianoche).
//  - «Anterior» se desactiva en el límite de 30 días y «Siguiente» en hoy; el destino siempre cae dentro
//    del intervalo. «Hoy» se desactiva cuando ya se está viendo hoy, y eso se indica además con el texto
//    «Es hoy».
//  - No tiene región `aria-live` propia: los anuncios dinámicos (cambio de fecha incluido) los hace la
//    pantalla que lo usa, en una única región.
//  - Una `date` no válida (no es una fecha real) se muestra como «Fecha no válida», sin poder avanzar ni
//    retroceder; «Hoy» sigue activo para salir de ese estado.

export interface DayNavigatorProps {
  // Fecha mostrada (YYYY-MM-DD).
  date: string;
  onChange: (date: string) => void;
  now?: Date | undefined;
  // Bloquea todos los controles (p. ej. mientras se carga el día).
  disabled?: boolean;
}

const longDateFormat = new Intl.DateTimeFormat('es-ES', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const shortDateFormat = new Intl.DateTimeFormat('es-ES', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

const utcDate = (date: string): Date => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
};

// «miércoles, 4 de noviembre de 2026» (el día de calendario, sin desplazarlo por la zona horaria).
export const formatLongDate = (date: string): string => {
  const text = longDateFormat.format(utcDate(date));
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export const DayNavigator = ({ date, onChange, now, disabled = false }: DayNavigatorProps) => {
  const [mounted] = useState(() => new Date());
  const instant = now ?? mounted;
  const valid = parseRouteDate(date) !== null;
  const today = todayInMadrid(instant);
  const { min, max } = trainingDateRange(instant);
  const isToday = valid && date === today;
  const clamp = (value: string): string => (value < min ? min : value > max ? max : value);

  const previousEnabled = valid && !disabled && canGoPrevious(date, instant);
  const nextEnabled = valid && !disabled && canGoNext(date, instant);
  const previousTarget = valid ? clamp(previousDay(date)) : today;
  const nextTarget = valid ? clamp(nextDay(date)) : today;
  const atLimit = valid && !canGoPrevious(date, instant);

  const describe = (value: string): string => shortDateFormat.format(utcDate(value));

  return (
    <nav aria-label="Navegación por días" className="space-y-2">
      <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 sm:flex sm:flex-wrap">
        <button
          type="button"
          className={secondaryButtonClass}
          aria-label={
            previousEnabled ? `Día anterior: ${describe(previousTarget)}` : 'Día anterior'
          }
          disabled={!previousEnabled}
          onClick={() => onChange(previousTarget)}
        >
          <span aria-hidden="true">←</span>
          <span className="ml-2 hidden sm:inline">Anterior</span>
        </button>

        <p className="order-first col-span-3 min-w-0 text-center sm:order-none sm:col-span-1 sm:flex-1">
          {valid ? (
            <>
              <time dateTime={date} className="font-semibold text-slate-900">
                {formatLongDate(date)}
              </time>
              {isToday && (
                <span className="ml-2 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">
                  Es hoy
                </span>
              )}
            </>
          ) : (
            <span className="font-semibold text-red-700">Fecha no válida</span>
          )}
        </p>

        <button
          type="button"
          className={secondaryButtonClass}
          aria-label={nextEnabled ? `Día siguiente: ${describe(nextTarget)}` : 'Día siguiente'}
          disabled={!nextEnabled}
          onClick={() => onChange(nextTarget)}
        >
          <span className="mr-2 hidden sm:inline">Siguiente</span>
          <span aria-hidden="true">→</span>
        </button>

        <button
          type="button"
          className={secondaryButtonClass}
          aria-label="Ir a hoy"
          disabled={disabled || isToday}
          onClick={() => onChange(today)}
        >
          Hoy
        </button>
      </div>

      {atLimit && (
        <p className="text-sm text-slate-600">
          Solo se puede registrar hasta 30 días atrás. Para fechas anteriores, usa el Historial.
        </p>
      )}
    </nav>
  );
};
