# Marca: originales del logotipo

Fuentes de partida del logotipo de Evolución Canina. **No se empaquetan en la aplicación**: la web usa los
derivados de `client/src/assets/brand/` y `client/public/` (ver «Marca e interfaz móvil» en el `README.md` de la
raíz y `client/src/components/BrandLogo.tsx`).

| Archivo                         | Qué es                                                                                                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `logo-transparent-original.png` | **Fuente actual.** PNG RGBA de 1254 × 1254 px con transparencia real (fondo e interior de la cara con alfa 0) y trazo negro. De aquí salen todos los derivados.               |
| `logo-original.jpg`             | Primera versión recibida: JPEG de 1254 × 1254 px, sin transparencia, fondo casi blanco y trazo azul marino. **Sustituida** por la anterior; se conserva solo como referencia. |

## Cómo se generaron los derivados

A partir de `logo-transparent-original.png`, sin redibujar ni cambiar el diseño:

1. Recorte al rectángulo del contenido (según el canal alfa) y lienzo cuadrado transparente con un 4 % de margen.
2. Reescalado a 256 × 256 px (Lanczos): `client/src/assets/brand/logo-256.png` (trazo negro, para fondos claros).
3. `client/src/assets/brand/logo-light-256.png`: el mismo canal alfa con el trazo en `#d9eee3` (`brand-100`), para el
   fondo verde oscuro de la barra lateral. Solo cambia el color; el dibujo y los bordes no se tocan.
4. Favicons (`favicon.ico` de 16, 32 y 48 px, `favicon-32.png`, `favicon-48.png`) y `apple-touch-icon.png` (180 px):
   el logo compuesto sobre fondo blanco, porque con transparencia el trazo negro no se vería en una pestaña oscura.

Los derivados se hicieron con un script puntual (Python y Pillow) que no forma parte del repositorio. A 16 px el
favicon es poco legible; una variante simplificada requeriría un diseño nuevo.
