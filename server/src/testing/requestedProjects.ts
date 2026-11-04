// Proyectos de Vitest pedidos de forma explícita en la línea de comandos (`--project <nombre>` o
// `--project=<nombre>`, repetible). Sirve para que el proyecto de integración, que escribe en una base de
// datos, solo se registre si alguien lo pide por su nombre exacto: `vitest run` a secas, o con un patrón
// (`--project "int*"`), ejecuta únicamente las pruebas unitarias.
export const requestedProjects = (argv: readonly string[]): string[] => {
  const names: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg === '--project') {
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith('-')) names.push(next);
    } else if (arg.startsWith('--project=')) {
      names.push(arg.slice('--project='.length));
    }
  }
  return names;
};

export const isIntegrationRequested = (argv: readonly string[]): boolean =>
  requestedProjects(argv).includes('integration');
