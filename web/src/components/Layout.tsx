/** The dashboard chrome: sidebar, top bar, page. */

import {NavLink, Outlet, useLocation} from 'react-router-dom';
import type {ReactElement} from 'react';

import {BrandMark, Icon} from '@/components/Icon';
import type {IconName} from '@/components/Icon';
import {Button} from '@/components/primitives';
import {useAuth} from '@/contexts/AuthContext';
import {useDevices} from '@/contexts/DeviceContext';
import {ICON_SIZE, ROUTES} from '@/utils/constants';
import {initials} from '@/utils/format';

interface NavEntry {
  to: string;
  label: string;
  icon: IconName;
  /** Exact match, for the index route. */
  end?: boolean;
}

const NAV: NavEntry[] = [
  {to: ROUTES.DASHBOARD, label: 'Dashboard', icon: 'home', end: true},
  {to: ROUTES.DEVICES, label: 'Devices', icon: 'smartphone'},
  {to: ROUTES.ACTIVITY, label: 'Activity', icon: 'activity'},
  {to: ROUTES.ALERTS, label: 'Alerts', icon: 'bell'},
  {to: ROUTES.SETTINGS, label: 'Settings', icon: 'sliders'},
];

const TITLES: Record<string, string> = {
  [ROUTES.DASHBOARD]: 'Dashboard',
  [ROUTES.DEVICES]: 'Devices',
  [ROUTES.ACTIVITY]: 'Activity',
  [ROUTES.ALERTS]: 'Alerts',
  [ROUTES.SETTINGS]: 'Settings',
  // Reached from Settings, not the sidebar.
  [ROUTES.PRIVACY]: 'Privacy policy',
};

/** Inset inside the 36px sidebar tile. */
const BRAND_TILE_MARK = 22;

export function Layout(): ReactElement {
  const {session, signOut} = useAuth();
  const {live} = useDevices();
  const {pathname} = useLocation();

  const title = TITLES[pathname] ?? 'Dashboard';
  const email = session?.email ?? '';

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="brand-tile">
            <BrandMark size={BRAND_TILE_MARK} />
          </span>
          <span className="brand-name">BeepMyDevice</span>
        </div>

        <nav className="sidebar-nav" aria-label="Sections">
          {NAV.map(entry => (
            <NavLink
              key={entry.to}
              to={entry.to}
              end={entry.end}
              className={({isActive}) => (isActive ? 'nav-item is-active' : 'nav-item')}
            >
              <Icon name={entry.icon} size={ICON_SIZE.large} />
              <span>{entry.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="identity">
            <span className="avatar">{initials(email)}</span>
            <span className="identity-text">
              <span className="identity-email" title={email}>
                {email}
              </span>
            </span>
          </div>
          <Button
            icon="log-out"
            onClick={() => void signOut()}
            className="btn-block btn-logout"
          >
            Log out
          </Button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <h1 className="topbar-title">{title}</h1>
          <div className="topbar-actions">
            <span className={live ? 'conn is-live' : 'conn'}>
              <span className="conn-dot" aria-hidden />
              {live ? 'Live' : 'Reconnecting…'}
            </span>
          </div>
        </header>

        <main className="page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
