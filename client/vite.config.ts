import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Evita CORS en desarrollo: el navegador habla solo con Vite.
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
