/** Routing and the authentication gate; everything behind it can assume a session. */

import {BrowserRouter, Navigate, Route, Routes} from 'react-router-dom';
import type {ReactElement} from 'react';

import {Layout} from '@/components/Layout';
import {AuthProvider, useAuth} from '@/contexts/AuthContext';
import {DeviceProvider} from '@/contexts/DeviceContext';
import {NetworkProvider} from '@/contexts/NetworkContext';
import {TERMS_VERSION} from '@/legal/documents';
import {ActivityPage} from '@/pages/ActivityPage';
import {AlertsPage} from '@/pages/AlertsPage';
import {AuthPage} from '@/pages/AuthPage';
import {DashboardPage} from '@/pages/DashboardPage';
import {DevicesPage} from '@/pages/DevicesPage';
import {ResetPasswordPage} from '@/pages/ResetPasswordPage';
import {SettingsPage} from '@/pages/SettingsPage';
import {TermsUpdatePage} from '@/pages/TermsUpdatePage';
import {ROUTES} from '@/utils/constants';

/*
 * The legal pages (/privacy, /terms, /delete-account) are not routes here:
 * they are static HTML rendered at build time from legal/documents.json, so
 * they read without JavaScript and the dashboard never holds a second copy.
 */

export function Gate(): ReactElement {
  const {session, restoring} = useAuth();

  // Avoids flashing the sign-in screen for returning users.
  if (restoring) {
    return <div className="auth-shell" aria-busy="true" />;
  }

  if (session === null) {
    return (
      <Routes>
        <Route path={ROUTES.LOGIN} element={<AuthPage />} />
        <Route path="*" element={<Navigate to={ROUTES.LOGIN} replace />} />
      </Routes>
    );
  }

  // Nothing behind the gate until the current Terms are accepted.
  if (session.terms_version !== TERMS_VERSION) {
    return <TermsUpdatePage />;
  }

  // Keyed on the account, not on "signed in": another tab can switch the
  // session from one user straight to another, and every list, record and the
  // status socket (authenticated as the old user) must be rebuilt for the new one.
  return (
    <DeviceProvider key={session.user_id}>
      <NetworkProvider key={session.user_id}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<DashboardPage />} />
            <Route path={ROUTES.DEVICES} element={<DevicesPage />} />
            <Route path={ROUTES.ACTIVITY} element={<ActivityPage />} />
            <Route path={ROUTES.ALERTS} element={<AlertsPage />} />
            <Route path={ROUTES.SETTINGS} element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        </Routes>
      </NetworkProvider>
    </DeviceProvider>
  );
}

export function App(): ReactElement {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Outside the gate: the link arrives by email, signed in or not. */}
          <Route path={ROUTES.RESET_PASSWORD} element={<ResetPasswordPage />} />
          <Route path="*" element={<Gate />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
