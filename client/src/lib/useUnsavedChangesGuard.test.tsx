// @vitest-environment jsdom
import { useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UnsavedChangesProvider, useUnsavedChanges } from './unsavedChanges';
import { useUnsavedChangesGuard } from './useUnsavedChangesGuard';

// Coherencia entre el estado de «cambios sin guardar» de una pantalla y el mecanismo que protege la salida
// (cierre de sesión, navegación del router y aviso del navegador).
//
// Causa que se protege aquí: `dirty` pasa a falso en un render, pero el mecanismo de protección se enteraba
// en un `useEffect` posterior (los efectos pasivos de una actualización que llega tras un `await` se ejecutan
// en una tarea aparte, después del commit). Entre el commit y ese efecto la pantalla ya mostraba «Guardado»
// mientras el cierre de sesión y la navegación seguían viendo «hay cambios».
//
// Estas pruebas no dependen de la carga de la máquina: reaccionan con un `MutationObserver`, que se ejecuta
// como microtarea justo después del commit y antes de cualquier efecto pasivo pendiente (el momento exacto
// en el que se producía el fallo intermitente), y comprueban entonces el estado real de la protección.
// Se usa React fuera de `act` a propósito: `act` vaciaría los efectos y taparía el intervalo.

interface Api {
  saveLater: () => Promise<void>;
  confirmLeave: () => true | Promise<boolean>;
  navigate: (to: string) => void | Promise<void>;
}

const Probe = ({ apiRef }: { apiRef: { current: Api | null } }) => {
  const [dirty, setDirty] = useState(true);
  const guard = useUnsavedChangesGuard(dirty);
  const { confirmLeave } = useUnsavedChanges();
  const navigate = useNavigate();
  // Las funciones son estables: basta con exponerlas una vez al montar.
  useEffect(() => {
    apiRef.current = {
      // El resultado del guardado llega tras un `await`, como en la pantalla real (no es un evento).
      saveLater: async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        setDirty(false);
      },
      confirmLeave,
      navigate,
    };
  }, [apiRef, confirmLeave, navigate]);

  return (
    <div>
      <p>{dirty ? 'Con cambios' : 'Guardado'}</p>
      {/* Una edición real es un evento de clic (prioridad discreta), no un resultado tardío. */}
      <button type="button" onClick={() => setDirty(true)}>
        Editar
      </button>
      {guard.open && <p role="alertdialog">Aviso de cambios</p>}
    </div>
  );
};

let root: Root;
let container: HTMLElement;
let router: ReturnType<typeof createMemoryRouter>;
const api: { current: Api | null } = { current: null };
const previousActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const mount = async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  container = document.createElement('div');
  document.body.appendChild(container);
  router = createMemoryRouter([
    {
      path: '*',
      element: (
        <UnsavedChangesProvider>
          <Probe apiRef={api} />
        </UnsavedChangesProvider>
      ),
    },
  ]);
  root = createRoot(container);
  root.render(<RouterProvider router={router} />);
  await waitUntil(() => container.textContent?.includes('Con cambios') === true);
  // Deja pasar los efectos del montaje: aquí se parte de un estado ya estable.
  await sleep(20);
};

const waitUntil = async (condition: () => boolean) => {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await sleep(5);
  }
  throw new Error('La condición no se cumplió a tiempo');
};

// `confirmLeave()` devuelve `true` (se puede salir) o una promesa que solo se resuelve cuando alguien
// responde al aviso. Se resume como texto para no esperar nunca a una promesa que queda pendiente a propósito.
const leaveDecision = (): 'sale sin preguntar' | 'pregunta' =>
  api.current!.confirmLeave() === true ? 'sale sin preguntar' : 'pregunta';

// Ejecuta `action` en la microtarea posterior al commit que muestra `text`: justo cuando el usuario (o un
// test) puede reaccionar a lo que ve, antes de que se ejecuten los efectos pasivos de ese commit.
const rightAfterCommitShowing = <T,>(text: string, action: () => T): Promise<T> =>
  new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (container.textContent?.includes(text) !== true) return;
      observer.disconnect();
      try {
        resolve(action());
      } catch (error) {
        reject(error);
      }
    });
    observer.observe(container, { childList: true, subtree: true, characterData: true });
  });

beforeEach(mount);

afterEach(async () => {
  root.unmount();
  container.remove();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    previousActEnvironment;
  api.current = null;
  await sleep(0);
});

describe('useUnsavedChangesGuard: coherencia con el estado de la pantalla', () => {
  it('justo al mostrarse «Guardado», el cierre de sesión ya no pregunta', async () => {
    const outcome = rightAfterCommitShowing('Guardado', leaveDecision);
    void api.current!.saveLater();
    // Preguntar aquí sería un aviso falso (y, al cancelarse solo, el cierre de sesión no se haría).
    expect(await outcome).toBe('sale sin preguntar');
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('justo al mostrarse «Guardado», la navegación del router ya no se detiene', async () => {
    const outcome = rightAfterCommitShowing('Guardado', async () => {
      await api.current!.navigate('/otra');
      return router.state.location.pathname;
    });
    void api.current!.saveLater();
    expect(await outcome).toBe('/otra');
  });

  it('con cambios pendientes sigue protegiendo el cierre de sesión', async () => {
    expect(leaveDecision()).toBe('pregunta');
    await waitUntil(() => container.querySelector('[role="alertdialog"]') !== null);
    expect(container.textContent).toContain('Aviso de cambios');
  });

  it('con cambios pendientes sigue deteniendo la navegación del router', async () => {
    await api.current!.navigate('/otra');
    expect(router.state.location.pathname).not.toBe('/otra');
    await waitUntil(() => container.querySelector('[role="alertdialog"]') !== null);
  });

  it('guardar y volver a editar: los cambios nuevos vuelven a estar protegidos de inmediato', async () => {
    const saved = rightAfterCommitShowing('Guardado', () => true);
    void api.current!.saveLater();
    await saved;
    await sleep(20);
    expect(leaveDecision()).toBe('sale sin preguntar');

    // Una edición es un evento discreto: la protección debe estar activa en cuanto se pinta el cambio.
    const protectedNow = rightAfterCommitShowing('Con cambios', leaveDecision);
    container.querySelector('button')!.click();
    expect(await protectedNow).toBe('pregunta');
  });
});
