import { useId } from 'react';
import { TRAINING_SHIFTS, type TrainingPlanShift, type TrainingShift } from '@dog-training/shared';
import { ShiftToggle } from '../ShiftToggle';

// Los cuatro interruptores de turno del editor del plan. Solo muestra el estado que recibe y comunica
// qué turno cambia y a qué valor: el padre actualiza el borrador (ver lib/planEdit.ts). No guarda nada ni
// llama a la API.
//  - Siempre los cuatro turnos y en el orden fijo de `shared` (casa, mañana, tarde, noche), venga como
//    venga `shifts`. Un turno ausente de `shifts` se muestra activado, como hace el servidor.
//  - Agrupados en un <fieldset> con leyenda; el texto informativo es su descripción accesible.

interface ShiftTogglesProps {
  shifts: readonly TrainingPlanShift[];
  onChange: (shift: TrainingShift, enabled: boolean) => void;
  // Bloquea los cuatro interruptores (p. ej. mientras se guarda el plan).
  disabled?: boolean;
}

export const ShiftToggles = ({ shifts, onChange, disabled = false }: ShiftTogglesProps) => {
  const noteId = useId();
  return (
    <fieldset aria-describedby={noteId} className="min-w-0 space-y-3">
      <legend className="text-lg font-semibold">Turnos</legend>
      <p id={noteId} className="text-sm text-slate-600">
        Desactivar un turno no elimina sus ejercicios ni sus puntuaciones
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TRAINING_SHIFTS.map((shift) => (
          <ShiftToggle
            key={shift}
            shift={shift}
            enabled={shifts.find((s) => s.shift === shift)?.enabled ?? true}
            disabled={disabled}
            onChange={(enabled) => onChange(shift, enabled)}
          />
        ))}
      </div>
    </fieldset>
  );
};
