import { TRAINING_SHIFT_LABELS, type TrainingShift } from '@dog-training/shared';

// Etiqueta compacta de un turno de entrenamiento (casa, mañana, tarde o noche). El texto, que sale de
// TRAINING_SHIFT_LABELS, es lo que indica el turno: el color solo ayuda a distinguirlos a simple vista.
// Mismo estilo que las etiquetas del catálogo (ExerciseBadges).

const base =
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset';

const tones: Record<TrainingShift, string> = {
  casa: 'bg-slate-100 text-slate-700 ring-slate-300',
  manana: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  tarde: 'bg-emerald-100 text-emerald-900 ring-emerald-300',
  noche: 'bg-slate-800 text-white ring-slate-800',
};

export const ShiftBadge = ({ shift }: { shift: TrainingShift }) => (
  <span className={`${base} ${tones[shift]}`}>{TRAINING_SHIFT_LABELS[shift]}</span>
);

// Turno de un registro de entrenamiento. Los registros anteriores a los turnos (o creados con «Registrar
// sesión») no tienen turno (`null`): se muestran como «Sin turno». Esa etiqueta es solo de la interfaz,
// no es un quinto turno.
export const LogShiftBadge = ({ shift }: { shift: TrainingShift | null }) =>
  shift === null ? (
    <span className={`${base} bg-white text-slate-500 ring-slate-300`}>Sin turno</span>
  ) : (
    <ShiftBadge shift={shift} />
  );
