import { describe, expect, it } from 'vitest';
import { isIntegrationRequested, requestedProjects } from './requestedProjects.js';

describe('requestedProjects', () => {
  it('sin --project no pide ningún proyecto', () => {
    expect(requestedProjects([])).toEqual([]);
    expect(requestedProjects(['run'])).toEqual([]);
  });

  it('lee --project <nombre> y --project=<nombre>, también repetidos', () => {
    expect(requestedProjects(['run', '--project', 'unit'])).toEqual(['unit']);
    expect(requestedProjects(['run', '--project=integration'])).toEqual(['integration']);
    expect(requestedProjects(['--project', 'unit', '--project=integration'])).toEqual([
      'unit',
      'integration',
    ]);
  });

  it('ignora un --project sin valor o seguido de otra opción', () => {
    expect(requestedProjects(['--project'])).toEqual([]);
    expect(requestedProjects(['--project', '--reporter=verbose'])).toEqual([]);
  });
});

describe('isIntegrationRequested', () => {
  it.each([
    [['run', '--project', 'integration']],
    [['run', '--project=integration']],
    [['run', '--project', 'unit', '--project', 'integration']],
    [['run', 'src/a.int.test.ts', '--project', 'integration']],
  ])('%j sí pide la integración', (argv) => {
    expect(isIntegrationRequested(argv)).toBe(true);
  });

  it.each([
    [[]],
    [['run']],
    [['run', 'src/a.int.test.ts']],
    [['run', '--project', 'unit']],
    [['run', '--project=unit']],
    // Un patrón no cuenta: solo el nombre exacto.
    [['run', '--project', 'int*']],
    [['run', '--project', 'integration-no']],
    [['run', '--project', 'Integration']],
    [['--reporter=integration']],
  ])('%j no pide la integración', (argv) => {
    expect(isIntegrationRequested(argv)).toBe(false);
  });
});
