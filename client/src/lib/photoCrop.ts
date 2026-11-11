// Matemática del recorte cuadrado de la fotografía de una mascota. Funciones puras (sin DOM) para poder
// probarlas: el componente solo traduce gestos a estas operaciones.
//
// El encuadre se guarda en coordenadas de la IMAGEN ORIGINAL, no en píxeles de pantalla: `cx`/`cy` son el
// centro de la zona visible y `zoom` ≥ 1 cuántas veces se amplía respecto a «cubrir» el cuadrado (zoom 1 =
// el lado menor de la imagen llena el recuadro). La zona visible es siempre un cuadrado de lado
// `min(ancho, alto) / zoom`, así que la proporción 1:1 se cumple por construcción y el resultado no
// depende del tamaño del recuadro en pantalla (móvil o escritorio).

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;

export interface CropState {
  cx: number;
  cy: number;
  zoom: number;
}

export interface CropRect {
  sx: number;
  sy: number;
  size: number;
}

export const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

// Lado (en píxeles de la imagen original) de la zona visible.
export const visibleSize = (width: number, height: number, zoom: number): number =>
  Math.min(width, height) / zoom;

// Mantiene el zoom en su rango y la zona visible dentro de la imagen (nunca se ve fondo vacío).
export const clampCrop = (state: CropState, width: number, height: number): CropState => {
  const zoom = clampNumber(state.zoom, MIN_ZOOM, MAX_ZOOM);
  const size = visibleSize(width, height, zoom);
  return {
    zoom,
    cx: clampNumber(state.cx, size / 2, width - size / 2),
    cy: clampNumber(state.cy, size / 2, height - size / 2),
  };
};

// Encuadre inicial: centrado y sin ampliar. Es solo el punto de partida: la persona lo ajusta.
export const initialCrop = (width: number, height: number): CropState => ({
  cx: width / 2,
  cy: height / 2,
  zoom: MIN_ZOOM,
});

// Zona de la imagen original que se recorta.
export const cropRect = (state: CropState, width: number, height: number): CropRect => {
  const { cx, cy, zoom } = clampCrop(state, width, height);
  const size = visibleSize(width, height, zoom);
  return { sx: cx - size / 2, sy: cy - size / 2, size };
};

// Arrastre de la imagen: un desplazamiento de `dx`/`dy` píxeles de pantalla sobre un recuadro de
// `viewport` píxeles mueve la imagen con el dedo (el centro va en sentido contrario).
export const panCrop = (
  state: CropState,
  dx: number,
  dy: number,
  viewport: number,
  width: number,
  height: number,
): CropState => {
  if (viewport <= 0) return clampCrop(state, width, height);
  const size = visibleSize(width, height, state.zoom);
  const perPixel = size / viewport;
  return clampCrop(
    { ...state, cx: state.cx - dx * perPixel, cy: state.cy - dy * perPixel },
    width,
    height,
  );
};

// Cambia el zoom manteniendo fijo el punto de la imagen que hay bajo (fx, fy), fracciones 0..1 del
// recuadro (0.5, 0.5 = el centro). Así el zoom con los dedos o la rueda «se agarra» al punto tocado.
export const zoomCropAt = (
  state: CropState,
  zoom: number,
  fx: number,
  fy: number,
  width: number,
  height: number,
): CropState => {
  const before = clampCrop(state, width, height);
  const next = clampNumber(zoom, MIN_ZOOM, MAX_ZOOM);
  const oldSize = visibleSize(width, height, before.zoom);
  const newSize = visibleSize(width, height, next);
  const pointX = before.cx - oldSize / 2 + fx * oldSize;
  const pointY = before.cy - oldSize / 2 + fy * oldSize;
  return clampCrop(
    {
      zoom: next,
      cx: pointX - fx * newSize + newSize / 2,
      cy: pointY - fy * newSize + newSize / 2,
    },
    width,
    height,
  );
};

// Posición y tamaño de la imagen COMPLETA dentro de un recuadro cuadrado, en porcentajes del recuadro:
// sirven tanto para el recuadro de edición como para las vistas previas, de cualquier tamaño.
export const imageLayout = (
  state: CropState,
  width: number,
  height: number,
): { widthPct: number; heightPct: number; leftPct: number; topPct: number } => {
  const { sx, sy, size } = cropRect(state, width, height);
  return {
    widthPct: (width / size) * 100,
    heightPct: (height / size) * 100,
    leftPct: (-sx / size) * 100,
    topPct: (-sy / size) * 100,
  };
};

// Pellizco con dos dedos, calculado SIEMPRE desde el estado al empezar el gesto (no de forma incremental),
// así no se acumula error ni hay saltos: con la misma separación y posición de los dedos el resultado es el
// mismo. El zoom es el del encuadre inicial por la razón entre la separación actual y la inicial; la zona de
// la imagen que había bajo el punto medio al empezar queda bajo el punto medio actual (con lo que también se
// arrastra con los dos dedos). Los puntos medios son fracciones 0..1 del recuadro.
export const pinchCrop = (
  start: CropState,
  startMid: { fx: number; fy: number },
  startDistance: number,
  mid: { fx: number; fy: number },
  distance: number,
  width: number,
  height: number,
): CropState => {
  const from = clampCrop(start, width, height);
  if (startDistance <= 0 || distance <= 0) return from;
  const zoom = clampNumber((from.zoom * distance) / startDistance, MIN_ZOOM, MAX_ZOOM);
  const oldSize = visibleSize(width, height, from.zoom);
  const newSize = visibleSize(width, height, zoom);
  const pointX = from.cx - oldSize / 2 + startMid.fx * oldSize;
  const pointY = from.cy - oldSize / 2 + startMid.fy * oldSize;
  return clampCrop(
    {
      zoom,
      cx: pointX - mid.fx * newSize + newSize / 2,
      cy: pointY - mid.fy * newSize + newSize / 2,
    },
    width,
    height,
  );
};
