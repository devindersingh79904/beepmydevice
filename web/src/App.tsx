/** Routing and the authentication gate; everything behind it can assume a session. */

import {BrowserRouter, Navigate, Route, Routes} from 'react-router-dom';
import type {ReactElement} from 'react';

import {Layout} from '@/components/Layout';
import {LegalShell} from '@/components/LegalShell';
import {AuthProvider, useAuth} from '@/contexts/AuthContext';
import {DeviceProvider} from '@/contexts/DeviceContext';
import {ActivityPage} from '@/pages/ActivityPage';
import {AlertsPage} from '@/pages/AlertsPage';
import {AuthPage} from '@/pages/AuthPage';
import {DashboardPage} from '@/pages/DashboardPage';
import {DevicesPage} from '@/pages/DevicesPage';
import {PrivacyPage} from '@/pages/PrivacyPage';
import {SettingsPage} from '@/pages/SettingsPage';
import {ROUTES} from '@/utils/constants';

function Gate(): ReactElement {
  const {session, restoring} = useAuth();

  // Avoids flashing the sign-in screen for returning users.
  if (restoring) {
    return <div className="auth-shell" aria-busy="true" />;
  }

  if (session === null) {
    return (
      <Routes>
        <Route path={ROUTES.LOGIN} element={<AuthPage />} />
        {/* The policy is public. */}
        <Route element={<LegalShell />}>
          <Route path={ROUTES.PRIVACY} element={<PrivacyPage />} />
        </Route>
        <Route path="*" element={<Navigate to={ROUTES.LOGIN} replace />} />
      </Routes>
    );
  }

  return (
    <DeviceProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path={ROUTES.DEVICES} element={<DevicesPage />} />
          <Route path={ROUTES.ACTIVITY} element={<ActivityPage />} />
          <Route path={ROUTES.ALERTS} element={<AlertsPage />} />
          <Route path={ROUTES.SETTINGS} element={<SettingsPage />} />
          <Route path={ROUTES.PRIVACY} element={<PrivacyPage />} />
        </Route>
        <Route path="*" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
      </Routes>
    </DeviceProvider>
  );
}

export function App(): ReactElement {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </BrowserRouter>
  );
}
