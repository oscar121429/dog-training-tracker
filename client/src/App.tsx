import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { RequireAuth } from './auth/RequireAuth';
import { AppShell } from './components/AppShell';
import { Layout } from './components/Layout';
import { DashboardPage } from './pages/DashboardPage';
import { ExerciseDetailPage } from './pages/ExerciseDetailPage';
import { ExerciseFormPage } from './pages/ExerciseFormPage';
import { ExercisesPage } from './pages/ExercisesPage';
import { HistoryPage } from './pages/HistoryPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { PetDetailPage } from './pages/PetDetailPage';
import { PetFormPage } from './pages/PetFormPage';
import { PlanEditorPage } from './pages/PlanEditorPage';
import { StatsPage } from './pages/StatsPage';
import { TrainingDayPage } from './pages/TrainingDayPage';
import { TrainingPetSelectPage } from './pages/TrainingPetSelectPage';
import { PetsPage } from './pages/PetsPage';
import { RegisterPage } from './pages/RegisterPage';
import { TrainingLogDetailPage } from './pages/TrainingLogDetailPage';
import { TrainingLogFormPage } from './pages/TrainingLogFormPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';

export const App = () => (
  <AuthProvider>
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="*" element={<HomePage />} />
      </Route>
      {/* Zona privada: nada se renderiza hasta que el servidor confirma la sesión. */}
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/app" element={<DashboardPage />} />
        <Route path="/app/mascotas" element={<PetsPage />} />
        <Route path="/app/mascotas/nueva" element={<PetFormPage />} />
        <Route path="/app/mascotas/:petId" element={<PetDetailPage />} />
        <Route path="/app/mascotas/:petId/editar" element={<PetFormPage />} />
        <Route path="/app/mascotas/:petId/plan" element={<PlanEditorPage />} />
        {/* Una sola ruta para con y sin fecha: cambiar de día no desmonta la pantalla. */}
        <Route path="/app/entrenar" element={<TrainingPetSelectPage />} />
        <Route path="/app/entrenar/:petId/:fecha?" element={<TrainingDayPage />} />
        <Route path="/app/ejercicios" element={<ExercisesPage />} />
        <Route path="/app/ejercicios/nuevo" element={<ExerciseFormPage />} />
        <Route path="/app/ejercicios/:exerciseId" element={<ExerciseDetailPage />} />
        <Route path="/app/ejercicios/:exerciseId/editar" element={<ExerciseFormPage />} />
        <Route path="/app/estadisticas" element={<StatsPage />} />
        <Route path="/app/historial" element={<HistoryPage />} />
        <Route path="/app/historial/nueva" element={<TrainingLogFormPage />} />
        <Route path="/app/historial/:logId" element={<TrainingLogDetailPage />} />
        <Route path="/app/historial/:logId/editar" element={<TrainingLogFormPage />} />
        <Route path="/app/*" element={<Navigate to="/app" replace />} />
      </Route>
    </Routes>
  </AuthProvider>
);
