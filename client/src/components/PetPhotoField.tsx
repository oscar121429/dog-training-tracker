import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { loadSourcePhoto, type SourcePhoto } from '../lib/photoProcess';
import { useMediaQuery } from '../lib/useMediaQuery';
import { Button } from './Button';
import { Icon } from './icons';
import { PetAvatar } from './PetAvatar';
import { PhotoCropper } from './PhotoCropper';
import { Alert } from './ui';

// Fotografía de una mascota: avatar actual + acciones. Es solo interfaz: quien lo usa decide qué hacer
// con el resultado (`onSave` envía el JPEG al servidor, o lo deja preparado en el alta; `onRemove`
// elimina). Ambos devuelven null si todo fue bien o un mensaje de error.
//
//  - «Añadir/Cambiar fotografía» abre el selector del sistema: en el móvil ofrece cámara, galería y
//    archivos. En pantallas táctiles hay además «Hacer foto», que abre directamente la cámara
//    (`capture`); en escritorio ese atributo se ignora, por eso el botón solo se muestra en táctiles.
//  - El archivo se valida (formato real, tamaño) y se abre en el recorte; nada se guarda hasta confirmar.
//  - Mientras se guarda no se puede volver a enviar, y cerrar el recorte o salir de la pantalla cancela la
//    subida en curso. Los object URLs se revocan siempre.

export type PhotoActionResult = string | null;

export interface PetPhotoFieldProps {
  name: string;
  // Fotografía actual (URL de la API o vista previa local), o null.
  photoUrl: string | null;
  onSave: (photo: Blob, signal: AbortSignal) => Promise<PhotoActionResult>;
  onRemove: (signal: AbortSignal) => Promise<PhotoActionResult>;
  // Texto bajo los botones (p. ej. cuándo se guarda la fotografía).
  note?: string;
}

const ACCEPT = 'image/jpeg,image/png,image/webp';

export const PetPhotoField = ({ name, photoUrl, onSave, onRemove, note }: PetPhotoFieldProps) => {
  const fileInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const cameraInput = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [source, setSource] = useState<SourcePhoto | null>(null);
  const [opening, setOpening] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const touch = useMediaQuery('(pointer: coarse)', false);

  // Al salir de la pantalla: se cancela lo que esté en curso y se libera la URL temporal.
  const sourceRef = useRef<SourcePhoto | null>(null);
  useEffect(() => {
    sourceRef.current = source;
  }, [source]);
  useEffect(
    () => () => {
      abort.current?.abort();
      sourceRef.current?.release();
    },
    [],
  );

  // Al cerrarse el recorte (guardado o cancelado) el foco vuelve al botón que lo abrió: el selector de
  // archivos del sistema no deja un elemento al que volver.
  useEffect(() => {
    if (source !== null) wasOpen.current = true;
    else if (wasOpen.current) {
      wasOpen.current = false;
      trigger.current?.focus();
    }
  }, [source]);

  const closeCropper = () => {
    abort.current?.abort();
    abort.current = null;
    source?.release();
    setSource(null);
  };

  const onFileChosen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Se vacía el campo para poder elegir otra vez el mismo archivo.
    event.target.value = '';
    if (file === undefined || opening) return;
    setMessage(null);
    setConfirmRemove(false);
    setOpening(true);
    const result = await loadSourcePhoto(file);
    setOpening(false);
    if (result.ok) setSource(result.photo);
    else setMessage(result.message);
  };

  const save = async (photo: Blob): Promise<string | null> => {
    const controller = new AbortController();
    abort.current = controller;
    const failure = await onSave(photo, controller.signal);
    if (controller.signal.aborted) return null;
    abort.current = null;
    if (failure === null) {
      source?.release();
      setSource(null);
    }
    return failure;
  };

  const remove = async () => {
    if (removing) return;
    setRemoving(true);
    setMessage(null);
    const controller = new AbortController();
    abort.current = controller;
    const failure = await onRemove(controller.signal);
    if (controller.signal.aborted) return;
    abort.current = null;
    setRemoving(false);
    setConfirmRemove(false);
    if (failure !== null) setMessage(failure);
  };

  const hasPhoto = photoUrl !== null;
  const busy = opening || removing;

  return (
    <div className="space-y-3" data-testid="pet-photo-field">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <PetAvatar
          name={name}
          photoUrl={photoUrl}
          size="xl"
          className="max-sm:size-20"
          fallback={name.trim() === '' ? 'paw' : 'initial'}
          alt={hasPhoto ? `Fotografía de ${name}` : ''}
        />
        <div className="flex min-w-0 flex-1 basis-44 flex-col items-start gap-2">
          <Button
            variant="secondary"
            leading={<Icon name="image" className="size-4" />}
            ref={trigger}
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            className="min-h-11"
          >
            {hasPhoto ? 'Cambiar fotografía' : 'Añadir fotografía'}
          </Button>
          {touch && (
            <Button
              variant="ghost"
              leading={<Icon name="camera" className="size-4" />}
              disabled={busy}
              onClick={() => cameraInput.current?.click()}
              className="min-h-11"
            >
              Hacer foto
            </Button>
          )}
        </div>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT}
        hidden
        tabIndex={-1}
        data-testid="photo-input-gallery"
        onChange={(event) => void onFileChosen(event)}
      />
      <input
        ref={cameraInput}
        type="file"
        accept={ACCEPT}
        capture="environment"
        hidden
        tabIndex={-1}
        data-testid="photo-input-camera"
        onChange={(event) => void onFileChosen(event)}
      />

      {opening && (
        <p role="status" className="text-sm text-ink-muted">
          Preparando la fotografía…
        </p>
      )}
      {message !== null && <Alert tone="error">{message}</Alert>}

      {hasPhoto &&
        (confirmRemove ? (
          <div
            role="group"
            aria-label="Confirmar eliminación de la fotografía"
            className="flex flex-wrap items-center gap-2"
          >
            <span className="text-sm text-ink">¿Quitar la fotografía de {name}?</span>
            <Button
              variant="danger"
              size="sm"
              loading={removing}
              loadingLabel="Quitando…"
              onClick={() => void remove()}
              className="min-h-11"
            >
              Sí, quitar
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={removing}
              onClick={() => setConfirmRemove(false)}
              className="min-h-11"
            >
              No
            </Button>
          </div>
        ) : (
          <Button
            variant="dangerOutline"
            size="sm"
            leading={<Icon name="trash" className="size-4" />}
            disabled={busy}
            onClick={() => setConfirmRemove(true)}
            className="min-h-11"
          >
            Eliminar fotografía
          </Button>
        ))}

      {note !== undefined && <p className="text-sm text-ink-muted">{note}</p>}

      {source !== null && (
        <PhotoCropper
          source={source}
          petName={name.trim() === '' ? 'tu mascota' : name}
          onConfirm={save}
          onCancel={closeCropper}
        />
      )}
    </div>
  );
};
