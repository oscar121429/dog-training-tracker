import { Link } from 'react-router-dom';
import { TrainingHistory } from '../components/TrainingHistory';
import { buttonClass } from '../components/ui';

// Historial general de sesiones de entrenamiento (/app/historial), con filtros por mascota, ejercicio
// y rango de fechas.
export const HistoryPage = () => (
  <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Historial</h1>
        <p className="mt-1 text-slate-600">Las sesiones de entrenamiento de tus mascotas.</p>
      </div>
      <Link to="/app/historial/nueva" className={buttonClass}>
        Registrar sesión
      </Link>
    </div>
    <TrainingHistory
      showFilters
      emptyText="Todavía no has registrado ninguna sesión de entrenamiento."
    />
  </div>
);
