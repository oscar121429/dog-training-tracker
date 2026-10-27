import { Route, Routes } from 'react-router-dom';
import { HomePage } from './pages/HomePage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';

export const App = () => (
  <Routes>
    <Route path="/" element={<HomePage />} />
    <Route path="/verify-email" element={<VerifyEmailPage />} />
  </Routes>
);
