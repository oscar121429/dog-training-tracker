// /api y /api/... sin distinguir mayúsculas: Express enruta /API/... a los routers de la API (su
// enrutado no distingue mayúsculas por defecto), así que todo lo que decide «esto es la API» (la
// web, la CSP) debe usar este mismo criterio para no divergir del enrutado real.
const API_PATH = /^\/api(\/|$)/i;

export const isApiPath = (requestPath: string): boolean => API_PATH.test(requestPath);
