// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as authService from '../services/auth';
import * as exercisesService from '../services/exercises';
import * as petsService from '../services/pets';
import { CUSTOM_EXERCISE, GLOBAL_EXERCISE, PET, SESSION } from '../testing/helpers';
import { AuthProvider } from './AuthContext';
import { usePetsAndExercises } from './usePetsAndExercises';

vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/exercises');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const exercises = vi.mocked(exercisesService);

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET] });
  exercises.listExercises.mockResolvedValue({
    kind: 'ok',
    data: [GLOBAL_EXERCISE, CUSTOM_EXERCISE],
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('usePetsAndExercises', () => {
  it('empieza cargando y después entrega las mascotas y los ejercicios', async () => {
    const { result } = renderHook(() => usePetsAndExercises(), { wrapper });
    expect(result.current.state).toEqual({ status: 'loading' });

    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(result.current.state).toEqual({
      status: 'ready',
      data: { pets: [PET], exercises: [GLOBAL_EXERCISE, CUSTOM_EXERCISE] },
    });
    expect(result.current.pets).toEqual({ status: 'ready', data: [PET] });
    expect(result.current.exercises.status).toBe('ready');
  });

  it('pide cada lista una sola vez, también tras varios renderizados', async () => {
    const { result, rerender } = renderHook(() => usePetsAndExercises(), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    rerender();
    rerender();
    expect(pets.listPets).toHaveBeenCalledTimes(1);
    expect(exercises.listExercises).toHaveBeenCalledTimes(1);
  });

  it('el estado conjunto es el mismo objeto mientras nada cambia', async () => {
    const { result, rerender } = renderHook(() => usePetsAndExercises(), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    const first = result.current.state;
    rerender();
    expect(result.current.state).toBe(first);
  });

  it('sigue cargando mientras falte una de las dos listas', async () => {
    let finish!: (value: Awaited<ReturnType<typeof exercisesService.listExercises>>) => void;
    exercises.listExercises.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { result } = renderHook(() => usePetsAndExercises(), { wrapper });

    await waitFor(() => expect(result.current.pets.status).toBe('ready'));
    expect(result.current.state).toEqual({ status: 'loading' });

    await act(async () => finish({ kind: 'ok', data: [GLOBAL_EXERCISE] }));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
  });

  it.each([
    ['las mascotas', () => pets.listPets.mockResolvedValue({ kind: 'error' })],
    ['los ejercicios', () => exercises.listExercises.mockResolvedValue({ kind: 'error' })],
  ])('si fallan %s, el estado conjunto es «error»', async (_name, fail) => {
    fail();
    const { result } = renderHook(() => usePetsAndExercises(), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe('error'));
  });

  it('si falla una lista, la otra sigue disponible por separado', async () => {
    exercises.listExercises.mockResolvedValue({ kind: 'error' });
    const { result } = renderHook(() => usePetsAndExercises(), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe('error'));
    expect(result.current.pets).toEqual({ status: 'ready', data: [PET] });
    expect(result.current.exercises.status).toBe('error');
  });

  it('un 404 de una lista se trata como error', async () => {
    pets.listPets.mockResolvedValue({ kind: 'not_found' });
    const { result } = renderHook(() => usePetsAndExercises(), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe('error'));
  });

  it('un 401 vuelve a comprobar la sesión (patrón de useRemote)', async () => {
    pets.listPets.mockResolvedValue({ kind: 'unauthenticated' });
    renderHook(() => usePetsAndExercises(), { wrapper });
    await waitFor(() => expect(auth.fetchSession.mock.calls.length).toBeGreaterThan(1));
  });

  it('reload vuelve a pedir las dos listas y recupera un error', async () => {
    pets.listPets.mockResolvedValueOnce({ kind: 'error' });
    const { result } = renderHook(() => usePetsAndExercises(), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe('error'));

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(pets.listPets).toHaveBeenCalledTimes(2);
    expect(exercises.listExercises).toHaveBeenCalledTimes(2);
  });

  it('reload mantiene la misma referencia entre renderizados', async () => {
    const { result, rerender } = renderHook(() => usePetsAndExercises(), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    const reload = result.current.reload;
    rerender();
    expect(result.current.reload).toBe(reload);
  });
});
