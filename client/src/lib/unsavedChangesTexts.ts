import type { UnsavedChangesDialogTexts } from '../components/UnsavedChangesDialog';

// Textos del aviso de «cambios sin guardar» (UnsavedChangesDialog) para cada situación. El editor del
// plan usa los textos predeterminados del diálogo, que son los de `planEditorTexts`.

export const planEditorTexts: UnsavedChangesDialogTexts = {
  title: 'Hay cambios sin guardar',
  description: 'Si sales ahora, perderás los cambios que has hecho en el plan.',
  stayLabel: 'Seguir editando',
  leaveLabel: 'Salir sin guardar',
};

// «Entrenar»: cambiar de día con puntuaciones u observaciones sin guardar.
export const trainingChangeDayTexts: UnsavedChangesDialogTexts = {
  title: 'Hay cambios sin guardar',
  description: 'Si cambias de día ahora, perderás las puntuaciones y observaciones sin guardar.',
  stayLabel: 'Seguir en este día',
  leaveLabel: 'Cambiar de día sin guardar',
};

// «Entrenar»: abandonar la pantalla (otra sección, otra mascota, cerrar sesión...).
export const trainingLeaveTexts: UnsavedChangesDialogTexts = {
  title: 'Hay cambios sin guardar',
  description: 'Si sales de Entrenar ahora, perderás las puntuaciones y observaciones sin guardar.',
  stayLabel: 'Seguir entrenando',
  leaveLabel: 'Salir sin guardar',
};

// «Entrenar»: cambiar de mascota.
export const trainingChangePetTexts: UnsavedChangesDialogTexts = {
  title: 'Hay cambios sin guardar',
  description:
    'Si cambias de mascota ahora, perderás las puntuaciones y observaciones sin guardar.',
  stayLabel: 'Seguir con esta mascota',
  leaveLabel: 'Cambiar de mascota sin guardar',
};

// «Entrenar»: hay guardados en curso. Salir no los cancela en el servidor, pero no se verá su resultado.
export const trainingSavingTexts: UnsavedChangesDialogTexts = {
  title: 'Hay un guardado en curso',
  description:
    'Si sales ahora no verás si el guardado ha terminado bien y perderás los demás cambios sin guardar.',
  stayLabel: 'Esperar',
  leaveLabel: 'Salir de todos modos',
};

// «Entrenar»: hay una puntuación quitándose.
export const trainingDeletingTexts: UnsavedChangesDialogTexts = {
  title: 'Se está quitando una puntuación',
  description: 'Si sales ahora no verás si se ha quitado y perderás los demás cambios sin guardar.',
  stayLabel: 'Esperar',
  leaveLabel: 'Salir de todos modos',
};
