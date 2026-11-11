// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourcePhoto } from '../lib/photoProcess';
import { PhotoCropper } from './PhotoCropper';

// Recorte: controles táctiles y alternativos, vista previa y confirmación. El recorte real con Canvas se
// simula (jsdom no tiene Canvas); la matemática se prueba aparte en lib/photoCrop.test.ts.

const processing = vi.hoisted(() => ({
  renderCroppedPhoto: vi.fn(),
  checkProcessedPhoto: vi.fn(),
}));
vi.mock('../lib/photoProcess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/photoProcess')>()),
  renderCroppedPhoto: processing.renderCroppedPhoto,
  checkProcessedPhoto: processing.checkProcessedPhoto,
}));

const source = (width = 4000, height = 3000): SourcePhoto => ({
  image: document.createElement('img'),
  width,
  height,
  url: 'blob:foto-de-prueba',
  release: vi.fn(),
});

const VIEWPORT_PX = 300;

beforeEach(() => {
  // jsdom no calcula el diseño: el recuadro mide 300 × 300 px.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: VIEWPORT_PX,
    bottom: VIEWPORT_PX,
    width: VIEWPORT_PX,
    height: VIEWPORT_PX,
    toJSON: () => ({}),
  });
  processing.renderCroppedPhoto.mockResolvedValue(
    new Blob([new Uint8Array(10)], { type: 'image/jpeg' }),
  );
  processing.checkProcessedPhoto.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const setup = (props: Partial<React.ComponentProps<typeof PhotoCropper>> = {}) => {
  const onConfirm = vi.fn().mockResolvedValue(null);
  const onCancel = vi.fn();
  const src = source();
  render(
    <PhotoCropper
      source={src}
      petName="Luna"
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onConfirm, onCancel, src, dialog: screen.getByRole('dialog') };
};

const viewport = () => screen.getByTestId('crop-viewport');
const mainImage = () => viewport().querySelector('img') as HTMLImageElement;
const layoutOf = (img: HTMLImageElement) => ({
  width: parseFloat(img.style.width),
  left: parseFloat(img.style.left),
  top: parseFloat(img.style.top),
});

describe('estructura y accesibilidad', () => {
  it('es un diálogo modal con título, instrucciones y los botones Cancelar y Guardar fotografía', () => {
    const { dialog } = setup();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Ajusta la fotografía de Luna' })).toBeTruthy();
    expect(within(dialog).getByText(/Arrastra la foto para encuadrarla/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Guardar fotografía' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cancelar y cerrar' })).toBeTruthy();
  });

  it('en móvil ocupa toda la pantalla y respeta las áreas seguras; desde sm es un cuadro centrado', () => {
    const { dialog } = setup();
    expect(dialog.className).toContain('h-dvh');
    expect(dialog.className).toContain('sm:max-w-md');
    expect(dialog.querySelector('header')?.className).toContain('safe-area-inset-top');
    expect(dialog.querySelector('footer')?.className).toContain('safe-area-inset-bottom');
  });

  it('el recuadro es cuadrado (1:1), captura los gestos táctiles y se puede enfocar', () => {
    setup();
    expect(viewport().className).toContain('aspect-square');
    expect(viewport().className).toContain('touch-none');
    expect(viewport().getAttribute('tabindex')).toBe('0');
  });

  it('los controles táctiles miden al menos 44 px', () => {
    const { dialog } = setup();
    for (const name of ['Alejar', 'Acercar', 'Cancelar y cerrar']) {
      expect(within(dialog).getByRole('button', { name }).className).toContain('size-11');
    }
    expect(within(dialog).getByLabelText('Zoom').className).toContain('h-11');
  });

  it('el resto de la página queda inerte mientras está abierto y se restaura al cerrar', () => {
    const page = document.createElement('main');
    document.body.appendChild(page);
    const { unmount } = render(
      <PhotoCropper source={source()} petName="Luna" onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(page.hasAttribute('inert')).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(page.hasAttribute('inert')).toBe(false);
    expect(document.body.style.overflow).toBe('');
    page.remove();
  });

  it('Escape cancela', () => {
    const { onCancel, dialog } = setup();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('el foco entra en el recuadro y Tab circula solo dentro del diálogo', () => {
    const { dialog } = setup();
    expect(document.activeElement).toBe(viewport());
    const last = within(dialog).getByRole('button', { name: 'Guardar fotografía' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: 'Cancelar y cerrar' }),
    );
  });
});

describe('encuadre inicial y vista previa', () => {
  it('no recorta el centro por su cuenta: parte centrado y sin ampliar, y la persona lo ajusta', () => {
    setup();
    const layout = layoutOf(mainImage());
    // 4000×3000 en un recuadro cuadrado: la imagen mide 4000/3000 = 133 % de ancho y se ve su centro.
    expect(layout.width).toBeCloseTo(133.33, 1);
    expect(layout.left).toBeCloseTo(-16.67, 1);
    expect(layout.top).toBeCloseTo(0);
  });

  it('muestra la vista previa en tres tamaños con el mismo encuadre, en directo', () => {
    setup();
    const previews = screen.getByTestId('crop-preview').querySelectorAll('img');
    expect(previews).toHaveLength(3);
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } });
    for (const img of previews) expect(parseFloat(img.style.width)).toBeCloseTo(266.67, 1);
    expect(screen.getByText('Así se verá en la aplicación.')).toBeTruthy();
  });
});

describe('zoom con controles alternativos (sin gestos)', () => {
  it('el deslizador amplía y los botones acercan y alejan', () => {
    setup();
    const before = layoutOf(mainImage()).width;
    fireEvent.click(screen.getByRole('button', { name: 'Acercar' }));
    const zoomed = layoutOf(mainImage()).width;
    expect(zoomed).toBeGreaterThan(before);
    fireEvent.click(screen.getByRole('button', { name: 'Alejar' }));
    expect(layoutOf(mainImage()).width).toBeCloseTo(before);
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '3' } });
    expect(layoutOf(mainImage()).width).toBeCloseTo(before * 3);
  });

  it('el zoom mínimo y el máximo deshabilitan su botón', () => {
    setup();
    expect((screen.getByRole('button', { name: 'Alejar' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '5' } });
    expect((screen.getByRole('button', { name: 'Acercar' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('el teclado mueve el encuadre y hace zoom', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } });
    const start = layoutOf(mainImage());
    fireEvent.keyDown(viewport(), { key: 'ArrowRight' });
    // Flecha derecha = ver más a la derecha (como desplazarse): la imagen se mueve a la izquierda.
    expect(layoutOf(mainImage()).left).toBeLessThan(start.left);
    fireEvent.keyDown(viewport(), { key: '+' });
    expect(layoutOf(mainImage()).width).toBeGreaterThan(start.width);
  });
});

describe('gestos táctiles', () => {
  const touch = (type: string, id: number, x: number, y: number) =>
    fireEvent(
      viewport(),
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        pointerId: id,
        clientX: x,
        clientY: y,
        pointerType: 'touch',
      }),
    );

  it('arrastrar con un dedo mueve la imagen siguiendo al dedo', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } });
    const start = layoutOf(mainImage());
    touch('pointerdown', 1, 150, 150);
    touch('pointermove', 1, 190, 170);
    touch('pointerup', 1, 190, 170);
    const end = layoutOf(mainImage());
    // El dedo bajó a la derecha y abajo: la imagen se desplaza con él.
    expect(end.left).toBeGreaterThan(start.left);
    expect(end.top).toBeGreaterThan(start.top);
  });

  it('no se puede arrastrar más allá del borde (nunca se ve fondo vacío)', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } });
    touch('pointerdown', 1, 0, 0);
    touch('pointermove', 1, 10000, 10000);
    const layout = layoutOf(mainImage());
    expect(layout.left).toBeLessThanOrEqual(0);
    expect(layout.top).toBeLessThanOrEqual(0);
  });

  it('pellizcar con dos dedos hace zoom; separarlos acerca y juntarlos aleja', () => {
    setup();
    const start = layoutOf(mainImage()).width;
    touch('pointerdown', 1, 100, 150);
    touch('pointerdown', 2, 200, 150);
    touch('pointermove', 2, 300, 150);
    const zoomedIn = layoutOf(mainImage()).width;
    expect(zoomedIn).toBeGreaterThan(start);
    touch('pointermove', 2, 150, 150);
    expect(layoutOf(mainImage()).width).toBeLessThan(zoomedIn);
    touch('pointerup', 2, 150, 150);
    touch('pointerup', 1, 100, 150);
  });

  it('el pellizco no tiene saltos: al levantar un dedo el otro sigue arrastrando desde donde está', () => {
    setup();
    touch('pointerdown', 1, 100, 150);
    touch('pointerdown', 2, 200, 150);
    touch('pointermove', 2, 260, 150);
    touch('pointerup', 2, 260, 150);
    const afterPinch = layoutOf(mainImage());
    // Un movimiento nulo del dedo restante no cambia nada.
    touch('pointermove', 1, 100, 150);
    expect(layoutOf(mainImage())).toEqual(afterPinch);
    touch('pointermove', 1, 120, 150);
    expect(layoutOf(mainImage()).left).not.toBe(afterPinch.left);
  });

  it('un gesto en el recuadro no desplaza la página (touch-action: none y sin rebote del fondo)', () => {
    setup();
    expect(viewport().className).toContain('touch-none');
    expect(document.querySelector('[role=dialog] .overscroll-contain')).not.toBeNull();
  });

  it('la rueda del ratón hace zoom en escritorio', () => {
    setup();
    const start = layoutOf(mainImage()).width;
    fireEvent.wheel(viewport(), { deltaY: -200, clientX: 150, clientY: 150 });
    expect(layoutOf(mainImage()).width).toBeGreaterThan(start);
  });
});

describe('confirmar y cancelar', () => {
  it('Cancelar y la X cierran sin guardar nada', () => {
    const { onCancel, onConfirm } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar y cerrar' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Guardar genera el JPEG con el encuadre elegido y lo entrega', async () => {
    const { onConfirm } = setup();
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar fotografía' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const [, crop] = processing.renderCroppedPhoto.mock.calls[0] as [unknown, { zoom: number }];
    expect(crop.zoom).toBe(2);
    expect((onConfirm.mock.calls[0] as [Blob])[0].type).toBe('image/jpeg');
  });

  it('evita envíos duplicados: dos pulsaciones seguidas generan un solo guardado', async () => {
    let finish: (value: null) => void = () => {};
    const onConfirm = vi.fn(() => new Promise<null>((resolve) => (finish = resolve)));
    setup({ onConfirm });
    const save = screen.getByRole('button', { name: 'Guardar fotografía' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Guardando…' }).getAttribute('aria-busy')).toBe(
      'true',
    );
    await act(async () => finish(null));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('si el guardado falla (p. ej. la red), muestra el mensaje y conserva el encuadre para reintentar', async () => {
    const onConfirm = vi
      .fn()
      .mockResolvedValueOnce('No hemos podido guardar la fotografía.')
      .mockResolvedValue(null);
    setup({ onConfirm });
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } });
    const save = () => screen.getByRole('button', { name: 'Guardar fotografía' });
    fireEvent.click(save());
    expect((await screen.findByRole('alert')).textContent).toContain('No hemos podido guardar');
    expect((screen.getByLabelText('Zoom') as HTMLInputElement).value).toBe('2');
    fireEvent.click(save());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
  });

  it('si no se puede procesar, muestra un mensaje comprensible y no envía nada', async () => {
    processing.renderCroppedPhoto.mockRejectedValue(new Error('canvas'));
    const { onConfirm } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar fotografía' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'No hemos podido preparar la fotografía',
    );
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('si el resultado no pasa la validación final (las reglas del servidor), no se envía', async () => {
    processing.checkProcessedPhoto.mockResolvedValue('La fotografía debe ser cuadrada.');
    const { onConfirm } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar fotografía' }));
    expect((await screen.findByRole('alert')).textContent).toContain('cuadrada');
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
