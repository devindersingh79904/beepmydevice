/** The dashboard chrome: sidebar, top bar, page. */

import {NavLink, Outlet, useLocation} from 'react-router-dom';
import type {ReactElement} from 'react';

import {BrandMark, Icon} from '@/components/Icon';
import type {IconName} from '@/components/Icon';
import {Button} from '@/components/primitives';
import {COMMON_STRINGS, LAYOUT_STRINGS as T} from '@/constants/strings';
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
  {to: ROUTES.DASHBOARD, label: T.NAV_DASHBOARD, icon: 'home', end: true},
  {to: ROUTES.DEVICES, label: T.NAV_DEVICES, icon: 'smartphone'},
  {to: ROUTES.ACTIVITY, label: T.NAV_ACTIVITY, icon: 'activity'},
  {to: ROUTES.ALERTS, label: T.NAV_ALERTS, icon: 'bell'},
  {to: ROUTES.SETTINGS, label: T.NAV_SETTINGS, icon: 'sliders'},
];

/** The top bar's title for each route: its nav label. */
const TITLES: Record<string, string> = Object.fromEntries(NAV.map(entry => [entry.to, entry.label]));

/** Inset inside the 36px sidebar tile. */
const BRAND_TILE_MARK = 22;

function Sidebar(): ReactElement {
  const {session, signOut} = useAuth();
  const email = session?.email ?? '';

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <span className="brand-tile">
          <BrandMark size={BRAND_TILE_MARK} />
        </span>
        <span className="brand-name">{COMMON_STRINGS.APP_NAME}</span>
      </div>

      <nav className="sidebar-nav" aria-label={T.SECTIONS_LABEL}>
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
        <Button icon="log-out" onClick={() => void signOut()} className="btn-block btn-logout">
          {T.LOG_OUT}
        </Button>
      </div>
    </aside>
  );
}

/**
 * The status socket's state. A superseded socket is not retried (BE-030), so
 * it says so quietly and offers a single reconnect instead of "Reconnecting…".
 */
function Connection(): ReactElement {
  const {live, superseded, reconnect} = useDevices();
  if (superseded) {
    return (
      <span className="conn">
        <span className="conn-dot" aria-hidden />
        <span>{T.PAUSED}</span>
        <Button variant="ghost" small onClick={reconnect}>
          {T.RECONNECT}
        </Button>
      </span>
    );
  }
  return (
    <span className={live ? 'conn is-live' : 'conn'}>
      <span className="conn-dot" aria-hidden />
      {live ? T.LIVE : T.RECONNECTING}
    </span>
  );
}

export function Layout(): ReactElement {
  const {pathname} = useLocation();

  return (
    <div className="shell">
      <Sidebar />
      <div className="main">
        <header className="topbar">
          <h1 className="topbar-title">{TITLES[pathname] ?? T.NAV_DASHBOARD}</h1>
          <div className="topbar-actions">
            <Connection />
          </div>
        </header>

        <main className="page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
