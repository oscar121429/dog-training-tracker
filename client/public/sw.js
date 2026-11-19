// Service worker mínimo de Evolución Canina. Existe solo para que la aplicación sea instalable.
//
// NO hace caché de nada y NO intercepta ninguna petición: no hay manejador `fetch`, ni Cache API, ni
// almacenamiento. Todas las peticiones (la API, las fotografías, los scripts, las hojas de estilo, las
// páginas…) van siempre a la red, como si no hubiera service worker. La aplicación no funciona sin
// conexión, y eso es una decisión: la API devuelve datos privados (`Cache-Control: no-store`) que no deben
// quedar guardados en el dispositivo.
//
// Actualización: `skipWaiting` activa la versión nueva sin esperar a que se cierren las pestañas, y
// `clients.claim` la pone a controlar las páginas ya abiertas. Como no guarda nada, no hay estado antiguo
// que migrar ni caché que invalidar.
//
// Un test (client/src/serviceWorkerScript.test.ts) vigila estas garantías.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
