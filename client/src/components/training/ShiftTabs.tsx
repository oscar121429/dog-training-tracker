import {
  TRAINING_SHIFT_LABELS,
  type TrainingDayShift,
  type TrainingShift,
} from '@dog-training/shared';
import { useId, useRef, type KeyboardEvent } from 'react';
import { summarizeShift } from '../../lib/trainingDayEdit';

// Pestañas de los cuatro turnos de «Entrenar» (patrón de pestañas de WAI-ARIA). Es solo de presentación:
// la selección y los datos llegan por props y el cambio se comunica con `onSelect`. Los contadores salen
// de `summarizeShift` (lib/trainingDayEdit.ts), sin cálculos propios.
//
// Un turno desactivado NO es una pestaña deshabilitada: sigue siendo enfocable y seleccionable para
// consultar su contenido, y se identifica con el texto «Desactivado» (además del estilo punteado y
// atenuado, que solo refuerza). La pestaña seleccionada se distingue por `aria-selected`, el texto en
// negrita y un trazo inferior grueso, no solo por el color.
//
// Teclado (activación automática: el foco y la selección se mueven a la vez):
//  - Flecha derecha / izquierda: siguiente / anterior pestaña, dando la vuelta en los extremos.
//  - Inicio / Fin: primera / última pestaña.
//  - Solo la pestaña seleccionada está en el orden de tabulación (`tabIndex` 0, las demás -1): Tab
//    entra en el grupo y sale de él con una sola pulsación.
//
// Paneles: cada pestaña declara `aria-controls` con `shiftPanelId(idPrefix, turno)`. Quien use el
// componente pinta el panel del turno seleccionado con ese `id`, `role="tabpanel"` y
// `aria-labelledby={shiftTabId(idPrefix, turno)}`. Para conocer el prefijo, que lo cree con `useId` y lo
// pase en `idPrefix`; si no se pasa, se genera uno propio.

export const shiftTabId = (idPrefix: string, shift: TrainingShift): string =>
  `${idPrefix}-tab-${shift}`;

export const shiftPanelId = (idPrefix: string, shift: TrainingShift): string =>
  `${idPrefix}-panel-${shift}`;

export interface ShiftTabsProps {
  // Los cuatro turnos del día, en orden (casa, mañana, tarde, noche).
  shifts: readonly TrainingDayShift[];
  selected: TrainingShift;
  onSelect: (shift: TrainingShift) => void;
  idPrefix?: string | undefined;
  // Nombre accesible del grupo de pestañas.
  label?: string;
}

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

const tabBase =
  'flex min-w-0 flex-col items-start gap-0.5 rounded-t-lg border-b-4 px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900';

export const ShiftTabs = ({
  shifts,
  selected,
  onSelect,
  idPrefix,
  label = 'Turnos de entrenamiento',
}: ShiftTabsProps) => {
  const generated = useId();
  const prefix = idPrefix ?? generated;
  const tabs = useRef(new Map<TrainingShift, HTMLButtonElement>());

  const moveTo = (shift: TrainingShift | undefined) => {
    if (shift === undefined) return;
    tabs.current.get(shift)?.focus();
    if (shift !== selected) onSelect(shift);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const last = shifts.length - 1;
    let target: number;
    switch (event.key) {
      case 'ArrowRight':
        target = index === last ? 0 : index + 1;
        break;
      case 'ArrowLeft':
        target = index === 0 ? last : index - 1;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    moveTo(shifts[target]?.shift);
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      aria-orientation="horizontal"
      className="grid grid-cols-2 gap-1 sm:grid-cols-4"
    >
      {shifts.map((shift, index) => {
        const { scored, pending } = summarizeShift(shift);
        const isSelected = shift.shift === selected;
        const name = TRAINING_SHIFT_LABELS[shift.shift];
        const scoredText = plural(scored, 'puntuado', 'puntuados');
        const pendingText = plural(pending, 'pendiente', 'pendientes');
        const tone = isSelected
          ? 'border-slate-900 bg-white font-semibold text-slate-900'
          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white';
        const disabledTone = shift.enabled ? '' : ' border-dashed text-slate-500';
        return (
          <button
            key={shift.shift}
            ref={(element) => {
              if (element) tabs.current.set(shift.shift, element);
              else tabs.current.delete(shift.shift);
            }}
            type="button"
            role="tab"
            id={shiftTabId(prefix, shift.shift)}
            aria-selected={isSelected}
            aria-controls={shiftPanelId(prefix, shift.shift)}
            aria-label={`${name}: ${scoredText}, ${pendingText}${
              shift.enabled ? '' : ', turno desactivado'
            }`}
            tabIndex={isSelected ? 0 : -1}
            className={`${tabBase} ${tone}${disabledTone}`}
            onClick={() => onSelect(shift.shift)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <span className="text-base">{name}</span>
            <span>{scoredText}</span>
            <span>{pendingText}</span>
            {!shift.enabled && (
              <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-400 ring-inset">
                Desactivado
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
