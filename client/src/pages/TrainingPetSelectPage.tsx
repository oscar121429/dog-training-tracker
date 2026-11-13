import { Link } from 'react-router-dom';
import type { Pet } from '@dog-training/shared';
import { useRemote } from '../auth/useRemote';
import { Icon } from '../components/icons';
import { Alert, buttonClass, secondaryButtonClass } from '../components/ui';
import { formatSex, formatWeight } from '../lib/petFormat';
import { listPets } from '../services/pets';

// Entrada de «Entrenar» (/app/entrenar): se elige la mascota que se va a entrenar. No hay mascota activa
// persistente: la elección vive solo en la ruta (/app/entrenar/:petId). Se muestra aunque solo haya una
// mascota. Reutiliza el servicio y el patrón de carga del listado de mascotas.

const PetOption = ({ pet }: { pet: Pet }) => {
  const details = [pet.breed, formatSex(pet.sex), formatWeight(pet.weightKg)].filter(Boolean);
  return (
    <li>
      <Link
        to={`/app/entrenar/${encodeURIComponent(pet.id)}`}
        className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-emerald-300 hover:shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
          <Icon name="paw" className="size-6" />
        </span>
        <span className="min-w-0">
          <span className="line-clamp-2 font-semibold break-words">Entrenar con {pet.name}</span>
          <span className="line-clamp-2 text-sm break-words text-slate-600">
            {details.length > 0 ? details.join(' · ') : 'Sin más datos'}
          </span>
        </span>
      </Link>
    </li>
  );
};

export const TrainingPetSelectPage = () => {
  const { state, reload } = useRemote(listPets, 'list');

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Entrenar</h1>
        <p className="mt-1 text-slate-600">Elige la mascota con la que vas a entrenar.</p>
      </header>

      {state.status === 'loading' && (
        <p className="py-10 text-center text-slate-600" role="status">
          Cargando tus mascotas…
        </p>
      )}

      {(state.status === 'error' || state.status === 'not_found') && (
        <div className="space-y-4">
          <Alert tone="error">No hemos podido cargar tus mascotas. Inténtalo de nuevo.</Alert>
          <button type="button" onClick={reload} className={secondaryButtonClass}>
            Reintentar
          </button>
        </div>
      )}

      {state.status === 'ready' && state.data.length === 0 && (
        <section
          aria-labelledby="no-pets-train"
          className="flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-14 text-center"
        >
          <span className="grid size-16 place-items-center rounded-full bg-emerald-50 text-emerald-700">
            <Icon name="paw" className="size-8" />
          </span>
          <h2 id="no-pets-train" className="mt-4 text-lg font-semibold">
            Aún no tienes mascotas
          </h2>
          <p className="mt-1 max-w-sm text-sm text-slate-600">
            Añade a tu perro para empezar a registrar su entrenamiento.
          </p>
          <Link to="/app/mascotas/nueva" className={`${buttonClass} mt-6 gap-2`}>
            <Icon name="plus" className="size-4" />
            Añadir mi primera mascota
          </Link>
        </section>
      )}

      {state.status === 'ready' && state.data.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Mascotas para entrenar">
          {state.data.map((pet) => (
            <PetOption key={pet.id} pet={pet} />
          ))}
        </ul>
      )}
    </div>
  );
};
