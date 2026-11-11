import { describe, expect, it } from 'vitest';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampCrop,
  cropRect,
  imageLayout,
  initialCrop,
  panCrop,
  pinchCrop,
  visibleSize,
  zoomCropAt,
} from './photoCrop';

// Matemática del recorte cuadrado (sin DOM). Imagen de ejemplo: 4000×3000 (apaisada, como una foto de móvil).
const W = 4000;
const H = 3000;

describe('recorte: encuadre inicial', () => {
  it('parte centrado y sin ampliar, y el cuadrado es el lado menor de la imagen', () => {
    const crop = initialCrop(W, H);
    expect(crop).toEqual({ cx: 2000, cy: 1500, zoom: 1 });
    expect(cropRect(crop, W, H)).toEqual({ sx: 500, sy: 0, size: 3000 });
  });

  it('funciona igual con imágenes verticales y cuadradas', () => {
    expect(cropRect(initialCrop(3000, 4000), 3000, 4000)).toEqual({ sx: 0, sy: 500, size: 3000 });
    expect(cropRect(initialCrop(800, 800), 800, 800)).toEqual({ sx: 0, sy: 0, size: 800 });
  });
});

describe('recorte: proporción 1:1 siempre', () => {
  it('la zona visible es cuadrada para cualquier zoom y posición', () => {
    for (const zoom of [1, 1.7, 3, 5]) {
      for (const [cx, cy] of [
        [0, 0],
        [2000, 1500],
        [4000, 3000],
      ] as const) {
        const rect = cropRect({ cx, cy, zoom }, W, H);
        expect(rect.size).toBeCloseTo(visibleSize(W, H, zoom));
        // Siempre dentro de la imagen: nunca se ve fondo vacío.
        expect(rect.sx).toBeGreaterThanOrEqual(-1e-9);
        expect(rect.sy).toBeGreaterThanOrEqual(-1e-9);
        expect(rect.sx + rect.size).toBeLessThanOrEqual(W + 1e-9);
        expect(rect.sy + rect.size).toBeLessThanOrEqual(H + 1e-9);
      }
    }
  });

  it('el diseño de la imagen (porcentajes) cubre siempre el recuadro', () => {
    const layout = imageLayout({ cx: 2000, cy: 1500, zoom: 2 }, W, H);
    // Con zoom 2 la zona visible mide 1500: la imagen completa ocupa 4000/1500 del recuadro.
    expect(layout.widthPct).toBeCloseTo((4000 / 1500) * 100);
    expect(layout.heightPct).toBeCloseTo(200);
    expect(layout.leftPct).toBeLessThanOrEqual(0);
    expect(layout.leftPct + layout.widthPct).toBeGreaterThanOrEqual(100 - 1e-9);
    expect(layout.topPct + layout.heightPct).toBeGreaterThanOrEqual(100 - 1e-9);
  });
});

describe('recorte: límites', () => {
  it('el zoom se mantiene entre el mínimo y el máximo', () => {
    expect(clampCrop({ cx: 2000, cy: 1500, zoom: 0.2 }, W, H).zoom).toBe(MIN_ZOOM);
    expect(clampCrop({ cx: 2000, cy: 1500, zoom: 50 }, W, H).zoom).toBe(MAX_ZOOM);
  });

  it('un centro fuera de la imagen se devuelve al borde', () => {
    const crop = clampCrop({ cx: -500, cy: 99999, zoom: 2 }, W, H);
    const size = visibleSize(W, H, 2);
    expect(crop.cx).toBe(size / 2);
    expect(crop.cy).toBe(H - size / 2);
  });
});

describe('recorte: arrastre', () => {
  it('arrastrar a la derecha mueve la imagen con el dedo (el centro va a la izquierda)', () => {
    const start = { cx: 2000, cy: 1500, zoom: 2 };
    // Recuadro de 300 px, zona visible de 1500: 5 píxeles de imagen por píxel de pantalla.
    const moved = panCrop(start, 30, 0, 300, W, H);
    expect(moved.cx).toBeCloseTo(2000 - 150);
    expect(moved.cy).toBe(1500);
  });

  it('no se puede arrastrar más allá del borde de la imagen', () => {
    const moved = panCrop({ cx: 2000, cy: 1500, zoom: 2 }, 100000, 100000, 300, W, H);
    const size = visibleSize(W, H, 2);
    expect(moved.cx).toBe(size / 2);
    expect(moved.cy).toBe(size / 2);
  });

  it('sin zoom (la imagen justo cubre el recuadro) solo se mueve a lo largo del lado largo', () => {
    const moved = panCrop(initialCrop(W, H), 50, 50, 300, W, H);
    expect(moved.cy).toBe(1500);
    expect(moved.cx).toBeLessThan(2000);
  });

  it('un recuadro de tamaño 0 no produce NaN', () => {
    const moved = panCrop(initialCrop(W, H), 10, 10, 0, W, H);
    expect(Number.isFinite(moved.cx)).toBe(true);
  });
});

describe('recorte: zoom', () => {
  it('el zoom alrededor del centro no mueve el centro', () => {
    const next = zoomCropAt(initialCrop(W, H), 3, 0.5, 0.5, W, H);
    expect(next.zoom).toBe(3);
    expect(next.cx).toBeCloseTo(2000);
    expect(next.cy).toBeCloseTo(1500);
  });

  it('el zoom se agarra al punto indicado: el punto bajo el dedo no se desplaza', () => {
    const start = { cx: 2000, cy: 1500, zoom: 1 };
    // Esquina superior izquierda del recuadro (0, 0) = punto (500, 0) de la imagen.
    const next = zoomCropAt(start, 2, 0, 0, W, H);
    const rect = cropRect(next, W, H);
    expect(rect.sx).toBeCloseTo(500);
    expect(rect.sy).toBeCloseTo(0);
    expect(rect.size).toBeCloseTo(1500);
  });

  it('no sale de los límites al ampliar y reducir', () => {
    let crop = zoomCropAt(initialCrop(W, H), 99, 1, 1, W, H);
    expect(crop.zoom).toBe(MAX_ZOOM);
    crop = zoomCropAt(crop, 0, 0, 0, W, H);
    expect(crop).toEqual(clampCrop(crop, W, H));
    expect(crop.zoom).toBe(MIN_ZOOM);
  });
});

describe('recorte: pellizco con dos dedos', () => {
  const start = { cx: 2000, cy: 1500, zoom: 2 };
  const mid = { fx: 0.5, fy: 0.5 };
  const pointUnder = (crop: typeof start, fx: number, fy: number) => {
    const rect = cropRect(crop, W, H);
    return { x: rect.sx + fx * rect.size, y: rect.sy + fy * rect.size };
  };

  it('el zoom es la razón entre la separación actual y la inicial', () => {
    expect(pinchCrop(start, mid, 100, mid, 150, W, H).zoom).toBeCloseTo(3);
    expect(pinchCrop(start, mid, 100, mid, 50, W, H).zoom).toBeCloseTo(1);
  });

  it('sin movimiento de los dedos no hay salto: el resultado es el encuadre de partida', () => {
    expect(pinchCrop(start, { fx: 0.2, fy: 0.7 }, 120, { fx: 0.2, fy: 0.7 }, 120, W, H)).toEqual(
      start,
    );
  });

  it('el centro del zoom es estable: el punto bajo el punto medio no se mueve', () => {
    for (const m of [
      { fx: 0.5, fy: 0.5 },
      { fx: 0.2, fy: 0.8 },
      { fx: 0.9, fy: 0.1 },
    ]) {
      const before = pointUnder(start, m.fx, m.fy);
      const after = pointUnder(pinchCrop(start, m, 100, m, 140, W, H), m.fx, m.fy);
      // Salvo que el borde de la imagen lo impida (clamp), el punto se mantiene.
      expect(Math.abs(after.x - before.x)).toBeLessThan(1);
      expect(Math.abs(after.y - before.y)).toBeLessThan(1);
    }
  });

  it('es determinista y no acumula error: depende solo del estado inicial y de los dedos actuales', () => {
    const direct = pinchCrop(start, mid, 100, { fx: 0.6, fy: 0.4 }, 180, W, H);
    // Pasando por posiciones intermedias distintas se llega exactamente al mismo resultado.
    pinchCrop(start, mid, 100, { fx: 0.9, fy: 0.9 }, 30, W, H);
    pinchCrop(start, mid, 100, { fx: 0.1, fy: 0.3 }, 400, W, H);
    expect(pinchCrop(start, mid, 100, { fx: 0.6, fy: 0.4 }, 180, W, H)).toEqual(direct);
  });

  it('mover los dos dedos a la vez arrastra la imagen', () => {
    const moved = pinchCrop(start, mid, 100, { fx: 0.6, fy: 0.5 }, 100, W, H);
    expect(moved.zoom).toBe(2);
    expect(moved.cx).toBeLessThan(start.cx);
  });

  it('respeta los límites de zoom y de la imagen, y una separación de 0 no rompe', () => {
    expect(pinchCrop(start, mid, 10, mid, 1000, W, H).zoom).toBe(MAX_ZOOM);
    expect(pinchCrop(start, mid, 1000, mid, 1, W, H).zoom).toBe(MIN_ZOOM);
    const edge = pinchCrop(start, { fx: 0, fy: 0 }, 100, { fx: 1, fy: 1 }, 100, W, H);
    expect(edge).toEqual(clampCrop(edge, W, H));
    expect(pinchCrop(start, mid, 0, mid, 50, W, H)).toEqual(start);
    expect(pinchCrop(start, mid, 50, mid, 0, W, H)).toEqual(start);
  });
});
