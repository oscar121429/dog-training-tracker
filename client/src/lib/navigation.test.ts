import { describe, expect, it } from 'vitest';
import { originFrom, originState } from './navigation';

describe('originFrom', () => {
  it('acepta rutas internas de la zona privada', () => {
    expect(originFrom({ from: '/app/mascotas/5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11' })).toBe(
      '/app/mascotas/5d1f3b0e-2c0a-4a43-8d57-0a6f3f1d9b11',
    );
    expect(originFrom({ from: '/app/ejercicios/abc' })).toBe('/app/ejercicios/abc');
  });

  it.each([
    undefined,
    null,
    'texto',
    {},
    { from: 5 },
    { from: 'https://malo.example/app/x' },
    { from: '//malo.example' },
    { from: '/login' },
    { from: '/app/../login' },
    { from: '/app//x' },
    { from: '/app/x?y=1' },
    { from: 'javascript:alert(1)' },
  ])('descarta %j', (state) => {
    expect(originFrom(state)).toBeUndefined();
  });

  it('originState no crea estado sin origen', () => {
    expect(originState(undefined)).toBeUndefined();
    expect(originState('/app/mascotas/x')).toEqual({ from: '/app/mascotas/x' });
  });
});
