import { useId } from 'react';
import { TRAINING_SHIFT_LABELS, type TrainingShift } from '@dog-training/shared';

// Interruptor de un turno de entrenamiento (casa, mañana, tarde o noche). Solo representa el estado y
// comunica el nuevo mediante `onChange`: no guarda nada ni llama a la API.
//  - Es un <button role="switch" aria-checked>: se enfoca con Tab y se activa con Espacio o Intro.
//  - El nombre accesible es el del turno; el estado se anuncia con aria-checked. El texto «Activado» /
//    «Desactivado» es visible siempre (no se depende solo del color) y se oculta a los lectores de pantalla
//    para no repetir lo que ya dice aria-checked.

interface ShiftToggleProps {
  shift: TrainingShift;
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  disabled?: boolean;
}

export const ShiftToggle = ({ shift, enabled, onChange, disabled = false }: ShiftToggleProps) => {
  const labelId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-labelledby={labelId}
      disabled={disabled}
      onClick={() => onChange(!enabled)}
      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 ${
        enabled
          ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      <span className="min-w-0">
        <span id={labelId} className="block font-semibold">
          {TRAINING_SHIFT_LABELS[shift]}
        </span>
        <span aria-hidden="true" className="block text-sm">
          {enabled ? 'Activado' : 'Desactivado'}
        </span>
      </span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
          enabled ? 'bg-emerald-600' : 'bg-slate-300'
        }`}
      >
        <span
          className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${
            enabled ? 'translate-x-5.5' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
};
