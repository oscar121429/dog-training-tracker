// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourcePhoto } from '../lib/photoProcess';
import * as authService from '../services/auth';
import * as petPhotoService from '../services/petPhoto';
import * as petsService from '../services/pets';
import * as trainingLogsService from '../services/trainingLogs';
import { PET, SESSION, renderApp } from '../testing/helpers';

// Fotografías de las mascotas en las pantallas: elegir, recortar, guardar, sustituir, eliminar y que el
// cambio llegue a todas las vistas (estado compartido) sin recargar. El procesamiento con Canvas se
// simula (jsdom no tiene Canvas ni decodificador de imágenes); la red, también.

const processing = vi.hoisted(() => ({
  loadSourcePhoto: vi.fn(),
  renderCroppedPhoto: vi.fn(),
  checkProcessedPhoto: vi.fn(),
}));
vi.mock('../lib/photoProcess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/photoProcess')>()),
  ...processing,
}));
vi.mock('../services/auth');
vi.mock('../services/pets');
vi.mock('../services/petPhoto');
vi.mock('../services/trainingLogs');
const auth = vi.mocked(authService);
const pets = vi.mocked(petsService);
const photos = vi.mocked(petPhotoService);
const logs = vi.mocked(trainingLogsService);

const OTHER = { ...PET, id: '6e2a4c1f-3d1b-4b54-9e68-1b7a4a2e0c22', name: 'Bruno' };
const WITH_PHOTO = { ...PET, photoUrl: `/api/pets/${PET.id}/photo?v=111` };
const NEW_URL = `/api/pets/${PET.id}/photo?v=222`;
const DETAIL = `/app/mascotas/${PET.id}`;

const release = vi.fn();
const fakeSource = (): SourcePhoto => ({
  image: document.createElement('img'),
  width: 4000,
  height: 3000,
  url: 'blob:original',
  release,
});

beforeEach(() => {
  auth.fetchSession.mockResolvedValue({ kind: 'authenticated', session: SESSION });
  pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });
  pets.getPet.mockResolvedValue({ kind: 'ok', data: PET });
  logs.listTrainingLogs.mockResolvedValue({
    kind: 'ok',
    data: { trainingLogs: [], nextCursor: null },
  });
  processing.loadSourcePhoto.mockResolvedValue({ ok: true, photo: fakeSource() });
  processing.renderCroppedPhoto.mockResolvedValue(
    new Blob([new Uint8Array(20)], { type: 'image/jpeg' }),
  );
  processing.checkProcessedPhoto.mockResolvedValue(null);
  photos.uploadPetPhoto.mockResolvedValue({ kind: 'ok', photoUrl: NEW_URL });
  photos.deletePetPhoto.mockResolvedValue({ kind: 'ok', photoUrl: null });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  release.mockClear();
});

const main = () => within(screen.getByRole('main'));
const chooseFile = (testId = 'photo-input-gallery', name = 'foto.jpg') => {
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type: 'image/jpeg' });
  fireEvent.change(screen.getByTestId(testId), { target: { files: [file] } });
};
const saveInCropper = async () => {
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar fotografía' }));
  return dialog;
};
const headerAvatarSrc = () =>
  screen.getByTestId('active-pet').querySelector('img')?.getAttribute('src') ?? null;

describe('ficha: mostrar la fotografía', () => {
  it('sin fotografía: avatar predeterminado y acción «Añadir fotografía» (sin eliminar)', async () => {
    renderApp(DETAIL);
    const section = await screen.findByRole('region', { name: 'Fotografía de Luna' });
    expect(within(section).getByRole('button', { name: 'Añadir fotografía' })).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Eliminar fotografía' })).toBeNull();
    expect(section.querySelector('img')).toBeNull();
    expect(
      within(main().getByRole('region', { name: 'Ficha de Luna' })).queryByRole('img'),
    ).toBeNull();
  });

  it('con fotografía: la muestra en la cabecera de la ficha y ofrece cambiarla o eliminarla', async () => {
    pets.getPet.mockResolvedValue({ kind: 'ok', data: WITH_PHOTO });
    renderApp(DETAIL);
    const hero = await screen.findByRole('region', { name: 'Ficha de Luna' });
    expect(hero.querySelector('img')?.getAttribute('src')).toBe(WITH_PHOTO.photoUrl);
    const section = screen.getByRole('region', { name: 'Fotografía de Luna' });
    expect(within(section).getByRole('button', { name: 'Cambiar fotografía' })).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'Eliminar fotografía' })).toBeTruthy();
  });
});

describe('selección de imagen', () => {
  it('la galería acepta solo JPEG, PNG y WebP y no fuerza la cámara', async () => {
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    const gallery = screen.getByTestId('photo-input-gallery');
    expect(gallery.getAttribute('accept')).toBe('image/jpeg,image/png,image/webp');
    expect(gallery.hasAttribute('capture')).toBe(false);
  });

  it('la cámara usa el atributo nativo capture, con los mismos formatos', async () => {
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    const camera = screen.getByTestId('photo-input-camera');
    expect(camera.getAttribute('capture')).toBe('environment');
    expect(camera.getAttribute('accept')).toBe('image/jpeg,image/png,image/webp');
  });

  it('«Hacer foto» solo aparece en pantallas táctiles', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('pointer: coarse'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      renderApp(DETAIL);
      expect(await screen.findByRole('button', { name: 'Hacer foto' })).toBeTruthy();
    } finally {
      window.matchMedia = original;
    }
    cleanup();
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    expect(screen.queryByRole('button', { name: 'Hacer foto' })).toBeNull();
  });

  it('un archivo no válido muestra un mensaje comprensible y no abre el recorte', async () => {
    processing.loadSourcePhoto.mockResolvedValue({
      ok: false,
      message: 'Formato no admitido. Usa una imagen JPEG, PNG o WebP.',
    });
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    chooseFile();
    expect((await screen.findByRole('alert')).textContent).toContain('Formato no admitido');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('elegir una imagen abre el recorte, y cancelar libera la URL temporal sin subir nada', async () => {
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    chooseFile();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(release).toHaveBeenCalledTimes(1);
    expect(photos.uploadPetPhoto).not.toHaveBeenCalled();
  });
});

describe('foco', () => {
  it('al cerrar el recorte el foco vuelve al botón que abrió la selección', async () => {
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    chooseFile();
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(screen.getByRole('region', { name: 'Fotografía de Luna' })).getByRole('button', {
          name: 'Añadir fotografía',
        }),
      ),
    );
  });
});

describe('guardar y sustituir', () => {
  it('sube el JPEG recortado con CSRF y la mascota correcta, y cierra el recorte', async () => {
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    chooseFile();
    await saveInCropper();
    await waitFor(() => expect(photos.uploadPetPhoto).toHaveBeenCalledTimes(1));
    const [csrf, petId, blob] = photos.uploadPetPhoto.mock.calls[0] as [string, string, Blob];
    expect([csrf, petId]).toEqual([SESSION.csrfToken, PET.id]);
    expect(blob.type).toBe('image/jpeg');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('actualiza al instante la ficha y TODAS las vistas con la lista compartida (cabecera)', async () => {
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    expect(headerAvatarSrc()).toBeNull();
    const listCalls = pets.listPets.mock.calls.length;
    // Tras guardar, la lista compartida se vuelve a pedir y ya trae la fotografía.
    pets.listPets.mockResolvedValue({
      kind: 'ok',
      data: [{ ...PET, photoUrl: NEW_URL }, OTHER],
    });
    chooseFile();
    await saveInCropper();
    await waitFor(() => expect(headerAvatarSrc()).toBe(NEW_URL));
    expect(pets.listPets.mock.calls.length).toBeGreaterThan(listCalls);
    // La ficha cambia sin volver a pedir la mascota ni recargar la página.
    const hero = screen.getByRole('region', { name: 'Ficha de Luna' });
    expect(hero.querySelector('img')?.getAttribute('src')).toBe(NEW_URL);
    expect(pets.getPet).toHaveBeenCalledTimes(1);
  });

  it('el listado refleja el cambio de fotografía sin recargar y sin pedir la lista dos veces', async () => {
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [{ ...PET, photoUrl: NEW_URL }, OTHER] });
    chooseFile();
    await saveInCropper();
    await waitFor(() => expect(headerAvatarSrc()).toBe(NEW_URL));
    const before = pets.listPets.mock.calls.length;
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Navegación de la aplicación' })).getByRole(
        'link',
        { name: 'Mis mascotas' },
      ),
    );
    const list = await screen.findByRole('list', { name: 'Lista de mascotas' });
    expect(list.querySelectorAll('li')[0]?.querySelector('img')?.getAttribute('src')).toBe(NEW_URL);
    // Entrar en el listado repite UNA petición (la del estado compartido), no una por pantalla.
    await waitFor(() => expect(pets.listPets.mock.calls.length).toBe(before + 1));
  });

  it('sustituir: el botón pasa a «Cambiar fotografía» y la URL nueva reemplaza a la anterior', async () => {
    pets.getPet.mockResolvedValue({ kind: 'ok', data: WITH_PHOTO });
    renderApp(DETAIL);
    const section = await screen.findByRole('region', { name: 'Fotografía de Luna' });
    chooseFile();
    await saveInCropper();
    await waitFor(() =>
      expect(
        screen
          .getByRole('region', { name: 'Ficha de Luna' })
          .querySelector('img')
          ?.getAttribute('src'),
      ).toBe(NEW_URL),
    );
    expect(within(section).getByRole('button', { name: 'Cambiar fotografía' })).toBeTruthy();
  });

  it('un fallo de red mantiene abierto el recorte con un mensaje y permite reintentar', async () => {
    photos.uploadPetPhoto.mockResolvedValueOnce({ kind: 'error' });
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    chooseFile();
    const dialog = await saveInCropper();
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'No hemos podido guardar la fotografía',
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar fotografía' }));
    await waitFor(() => expect(photos.uploadPetPhoto).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('si el servidor rechaza la imagen, muestra su motivo', async () => {
    photos.uploadPetPhoto.mockResolvedValue({
      kind: 'invalid',
      message: 'La fotografía debe ser cuadrada.',
    });
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    chooseFile();
    const dialog = await saveInCropper();
    expect((await within(dialog).findByRole('alert')).textContent).toContain('cuadrada');
  });

  it('una sesión caducada vuelve a comprobar la sesión (RequireAuth decide si redirige a /login)', async () => {
    photos.uploadPetPhoto.mockResolvedValue({ kind: 'unauthenticated' });
    renderApp(DETAIL);
    await screen.findByRole('region', { name: 'Fotografía de Luna' });
    const sessionCalls = auth.fetchSession.mock.calls.length;
    chooseFile();
    await saveInCropper();
    await waitFor(() => expect(auth.fetchSession.mock.calls.length).toBeGreaterThan(sessionCalls));
  });
});

describe('eliminar', () => {
  it('pide confirmación, elimina y vuelve al avatar predeterminado en todas las vistas', async () => {
    pets.getPet.mockResolvedValue({ kind: 'ok', data: WITH_PHOTO });
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [WITH_PHOTO, OTHER] });
    renderApp(DETAIL);
    const section = await screen.findByRole('region', { name: 'Fotografía de Luna' });
    await waitFor(() => expect(headerAvatarSrc()).toBe(WITH_PHOTO.photoUrl));
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [PET, OTHER] });

    fireEvent.click(within(section).getByRole('button', { name: 'Eliminar fotografía' }));
    expect(photos.deletePetPhoto).not.toHaveBeenCalled();
    fireEvent.click(within(section).getByRole('button', { name: 'Sí, quitar' }));

    await waitFor(() => expect(photos.deletePetPhoto).toHaveBeenCalledTimes(1));
    expect(photos.deletePetPhoto.mock.calls[0]?.slice(0, 2)).toEqual([SESSION.csrfToken, PET.id]);
    await waitFor(() => expect(headerAvatarSrc()).toBeNull());
    expect(screen.getByRole('region', { name: 'Ficha de Luna' }).querySelector('img')).toBeNull();
    expect(within(section).getByRole('button', { name: 'Añadir fotografía' })).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Eliminar fotografía' })).toBeNull();
  });

  it('«No» cancela la confirmación sin eliminar', async () => {
    pets.getPet.mockResolvedValue({ kind: 'ok', data: WITH_PHOTO });
    renderApp(DETAIL);
    const section = await screen.findByRole('region', { name: 'Fotografía de Luna' });
    fireEvent.click(within(section).getByRole('button', { name: 'Eliminar fotografía' }));
    fireEvent.click(within(section).getByRole('button', { name: 'No' }));
    expect(photos.deletePetPhoto).not.toHaveBeenCalled();
    expect(within(section).getByRole('button', { name: 'Eliminar fotografía' })).toBeTruthy();
  });

  it('si falla, avisa y conserva la fotografía', async () => {
    pets.getPet.mockResolvedValue({ kind: 'ok', data: WITH_PHOTO });
    photos.deletePetPhoto.mockResolvedValue({ kind: 'error' });
    renderApp(DETAIL);
    const section = await screen.findByRole('region', { name: 'Fotografía de Luna' });
    fireEvent.click(within(section).getByRole('button', { name: 'Eliminar fotografía' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Sí, quitar' }));
    expect((await within(section).findByRole('alert')).textContent).toContain('No hemos podido');
    expect(
      screen
        .getByRole('region', { name: 'Ficha de Luna' })
        .querySelector('img')
        ?.getAttribute('src'),
    ).toBe(WITH_PHOTO.photoUrl);
  });
});

describe('otras pantallas usan la fotografía de la mascota', () => {
  it('el listado muestra la fotografía en la tarjeta y el avatar predeterminado en las demás', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [WITH_PHOTO, OTHER] });
    renderApp('/app/mascotas');
    const list = await screen.findByRole('list', { name: 'Lista de mascotas' });
    const items = list.querySelectorAll('li');
    expect(items[0]?.querySelector('img')?.getAttribute('src')).toBe(WITH_PHOTO.photoUrl);
    expect(items[1]?.querySelector('img')).toBeNull();
    expect(items[1]?.querySelector('svg')).not.toBeNull();
  });

  it('el selector de la cabecera muestra la fotografía de la mascota activa', async () => {
    pets.listPets.mockResolvedValue({ kind: 'ok', data: [WITH_PHOTO, OTHER] });
    renderApp('/app/mascotas');
    await screen.findByRole('list', { name: 'Lista de mascotas' });
    await waitFor(() => expect(headerAvatarSrc()).toBe(WITH_PHOTO.photoUrl));
  });
});

describe('formularios', () => {
  it('edición: el campo de fotografía está en el formulario y cambiarla no recarga ni pierde lo escrito', async () => {
    renderApp(`${DETAIL}/editar`);
    const name = await screen.findByLabelText('Nombre *');
    fireEvent.change(name, { target: { value: 'Luna II' } });
    chooseFile();
    await saveInCropper();
    await waitFor(() => expect(photos.uploadPetPhoto).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Mismo campo, mismo texto: el formulario no se desmontó.
    expect((screen.getByLabelText('Nombre *') as HTMLInputElement).value).toBe('Luna II');
    expect(pets.getPet).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('img', { name: 'Fotografía de Luna II' })).toBeTruthy();
  });

  describe('alta', () => {
    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:vista-previa');
      URL.revokeObjectURL = vi.fn();
    });

    const fillName = (value = 'Rex') =>
      fireEvent.change(screen.getByLabelText('Nombre *'), { target: { value } });

    it('la fotografía queda preparada (vista previa local) y se sube tras crear la mascota', async () => {
      pets.createPet.mockResolvedValue({ kind: 'ok', data: { ...PET, id: OTHER.id, name: 'Rex' } });
      pets.getPet.mockResolvedValue({ kind: 'ok', data: { ...PET, id: OTHER.id, name: 'Rex' } });
      renderApp('/app/mascotas/nueva');
      await screen.findByLabelText('Nombre *');
      fillName();
      chooseFile();
      await saveInCropper();
      // Aún no existe la mascota: nada se ha enviado, pero ya se ve la vista previa.
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(photos.uploadPetPhoto).not.toHaveBeenCalled();
      expect(screen.getByRole('img', { name: 'Fotografía de Rex' }).getAttribute('src')).toBe(
        'blob:vista-previa',
      );

      fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));
      await waitFor(() => expect(photos.uploadPetPhoto).toHaveBeenCalledTimes(1));
      // Primero se crea la mascota y después se sube la fotografía a SU id.
      expect(pets.createPet.mock.invocationCallOrder[0]).toBeLessThan(
        photos.uploadPetPhoto.mock.invocationCallOrder[0] as number,
      );
      expect(photos.uploadPetPhoto.mock.calls[0]?.[1]).toBe(OTHER.id);
      await screen.findByRole('region', { name: 'Ficha de Rex' });
      expect(screen.queryByText(/no hemos podido subir la fotografía/)).toBeNull();
    });

    it('si la fotografía no se puede subir, la mascota se crea igualmente y la ficha lo avisa', async () => {
      pets.createPet.mockResolvedValue({ kind: 'ok', data: { ...PET, id: OTHER.id, name: 'Rex' } });
      pets.getPet.mockResolvedValue({ kind: 'ok', data: { ...PET, id: OTHER.id, name: 'Rex' } });
      photos.uploadPetPhoto.mockResolvedValue({ kind: 'error' });
      renderApp('/app/mascotas/nueva');
      await screen.findByLabelText('Nombre *');
      fillName();
      chooseFile();
      await saveInCropper();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));
      expect(await screen.findByText(/no hemos podido subir la fotografía/)).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Ficha de Rex' })).toBeTruthy();
    });

    it('sin fotografía no se sube nada, y quitar la preparada también cancela la subida', async () => {
      pets.createPet.mockResolvedValue({ kind: 'ok', data: { ...PET, id: OTHER.id, name: 'Rex' } });
      pets.getPet.mockResolvedValue({ kind: 'ok', data: { ...PET, id: OTHER.id, name: 'Rex' } });
      renderApp('/app/mascotas/nueva');
      await screen.findByLabelText('Nombre *');
      fillName();
      chooseFile();
      await saveInCropper();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const field = screen.getByTestId('pet-photo-field');
      fireEvent.click(within(field).getByRole('button', { name: 'Eliminar fotografía' }));
      fireEvent.click(within(field).getByRole('button', { name: 'Sí, quitar' }));
      await waitFor(() =>
        expect(within(field).getByRole('button', { name: 'Añadir fotografía' })).toBeTruthy(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Guardar mascota' }));
      await screen.findByRole('region', { name: 'Ficha de Rex' });
      expect(photos.uploadPetPhoto).not.toHaveBeenCalled();
    });

    it('revoca la URL de la vista previa al salir de la pantalla', async () => {
      const { unmount } = renderApp('/app/mascotas/nueva');
      await screen.findByLabelText('Nombre *');
      chooseFile();
      await saveInCropper();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      unmount();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:vista-previa');
    });
  });
});
