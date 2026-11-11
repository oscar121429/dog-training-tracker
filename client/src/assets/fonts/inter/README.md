# Inter (tipografía)

Fuente **Inter** (variable, eje de peso 100–900), alojada en el proyecto: la aplicación no carga fuentes de
ningún servidor externo.

- **Origen:** paquete npm `@fontsource-variable/inter` 5.3.0 (redistribución de Inter, proyecto
  <https://github.com/rsms/inter>). Se descargó con `npm pack` para extraer los archivos; **no es una
  dependencia** del proyecto.
- **Archivos:** `inter-latin-wght-normal.woff2` (48 KB) e `inter-latin-ext-wght-normal.woff2` (85 KB).
  El navegador descarga solo el subconjunto que necesita (`unicode-range` en `src/index.css`).
- **Licencia:** SIL Open Font License 1.1, copia íntegra en [`OFL.txt`](./OFL.txt) (copyright 2016 The
  Inter Project Authors). La OFL permite usar y redistribuir la fuente junto con la aplicación; **hay que
  conservar este aviso y el texto de la licencia** al distribuirla, y no venderla por separado.
- **Actualizar:** sustituir los dos `.woff2` por los de una versión nueva del mismo paquete y copiar su
  `LICENSE` como `OFL.txt`.
