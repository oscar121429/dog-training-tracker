// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrainingLog } from '@dog-training/shared';
import { scoreDescription } from '../lib/trainingFormat';
import * as authService from '../services/auth';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import { CUSTOM_EXERCISE, GLOBAL_EXERCISE, LOG, PET, SESSION, renderApp } from '../testing/helpers';

// Estructura de la tarjeta del historial (maquetación móvil). Lo que se protege: la puntuación vive en su
// propio elemento, alineada a la derecha, y no comparte contenedor con la descripción ni con los textos
// variables; las acciones tienen zonas táctiles de al menos 44 px en móvil.

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/exercises');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const exercises = vi.mocked(exercisesService);
const logs = vi.mocked(trainingLogsService);

const SCORES = [2, 3, 4] as const;
const LOGS: TrainingLog[] = SCORES.map((score, index) => ({
  ...LOG,
  id: `9c1f3b0e-2c0a-4a43-8d57-0a6f3f1d9c0${index}`,
  score,
  // Textos de longitud muy distinta: la posición de la puntuación no debe depender de ellos.
  notes:
    index === 1
      ? 'Una observación bastante más larga que las demás, para forzar varias líneas.'
      : null,
}));

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET] });
  exercises.listExercises.mockResolvedValue({
    kind: 'ok',
    data: [GLOBAL_EXERCISE, CUSTOM_EXERCISE],
  });
  logs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: LOGS, nextCursor: null },
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const cards = async () =>
  within(await screen.findByRole('list', { name: 'Lista de sesiones' })).getAllByRole('listitem');

describe('tarjeta del historial', () => {
  it('la puntuación está en su propio elemento, alineada a la derecha, igual en todas las tarjetas', async () => {
    renderApp('/app/historial');
    const items = await cards();
    expect(items).toHaveLength(SCORES.length);

    items.forEach((item, index) => {
      const score = within(item).getByText(`${SCORES[index]} de 4`);
      // Elemento propio (sin texto de otra cosa dentro) y alineado a la derecha, con las mismas clases.
      expect(score.textContent).toBe(`${SCORES[index]} de 4`);
      expect(score.className).toContain('text-right');
      expect(score.className).toContain('tabular-nums');
    });
    const classes = items.map(
      (item, index) => within(item).getByText(`${SCORES[index]} de 4`).className,
    );
    expect(new Set(classes).size).toBe(1);
  });

  it('la descripción de la puntuación es otro elemento, alineado a la izquierda en móvil', async () => {
    renderApp('/app/historial');
    const [first] = await cards();
    const description = within(first as HTMLElement).getByText(scoreDescription(SCORES[0]));
    const score = within(first as HTMLElement).getByText('2 de 4');
    expect(description).not.toBe(score);
    expect(description.contains(score)).toBe(false);
    expect(score.contains(description)).toBe(false);
    // Móvil: sin `text-right` (solo desde `sm`).
    expect(description.className).not.toMatch(/(^|\s)text-right/);
    expect(description.className).toContain('sm:text-right');
  });

  it('Ver, Editar y Eliminar tienen zona táctil de 44 px (min-h-11) y el mismo estilo de fila', async () => {
    renderApp('/app/historial');
    for (const item of await cards()) {
      const ver = within(item).getByRole('link', { name: /^Ver/ });
      const editar = within(item).getByRole('link', { name: /^Editar/ });
      const eliminar = within(item).getByRole('button', { name: /^Eliminar/ });
      for (const action of [ver, editar, eliminar]) {
        expect(action.className).toContain('min-h-11');
        expect(action.className).toContain('min-w-11');
      }
    }
  });
});
