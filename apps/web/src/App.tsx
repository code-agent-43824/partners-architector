import { Navigate, Route, Routes } from 'react-router-dom';

import { ProtectedRoute } from './auth/ProtectedRoute';
import { AppLayout } from './components/AppLayout';
import { AgreementPage } from './pages/AgreementPage';
import { LoginPage } from './pages/LoginPage';
import { CabinetPage } from './pages/partner/CabinetPage';
import { PartnerLayout } from './pages/partner/PartnerLayout';
import { QuestionnairePage } from './pages/partner/QuestionnairePage';
import { AboutStep } from './pages/partnership/AboutStep';
import { CompatibilityStep } from './pages/partnership/CompatibilityStep';
import { PartnershipLayout } from './pages/partnership/PartnershipLayout';
import { PartnersStep } from './pages/partnership/PartnersStep';
import { SessionsStep } from './pages/partnership/SessionsStep';
import { PartnershipsPage } from './pages/PartnershipsPage';
import { ProfilePage } from './pages/ProfilePage';
import { ScenarioPage } from './pages/ScenarioPage';

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      {/* Partner cabinet (D10): opened by a secret link, no account (ADR 0004). */}
      <Route path="/q/:token" element={<PartnerLayout />}>
        <Route index element={<CabinetPage />} />
        <Route path="questionnaire" element={<QuestionnairePage />} />
      </Route>
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/" element={<PartnershipsPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/partnerships/:id" element={<PartnershipLayout />}>
          <Route index element={<AboutStep />} />
          <Route path="partners" element={<PartnersStep />} />
          <Route path="compatibility" element={<CompatibilityStep />} />
          <Route path="sessions" element={<SessionsStep />} />
        </Route>
        <Route path="/partnerships/:partnershipId/sessions/:sessionId" element={<ScenarioPage />} />
        <Route
          path="/partnerships/:partnershipId/sessions/:sessionId/agreement"
          element={<AgreementPage />}
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
