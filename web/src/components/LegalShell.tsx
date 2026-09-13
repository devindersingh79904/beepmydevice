/** The chrome for a legal document when nobody is signed in. */

import {Link, Outlet} from 'react-router-dom';
import type {ReactElement} from 'react';

import {BrandMark} from '@/components/Icon';
import {ICON_SIZE, ROUTES} from '@/utils/constants';

export function LegalShell(): ReactElement {
  return (
    <div className="legal-shell">
      <header className="legal-shell-bar">
        <Link to={ROUTES.LOGIN} className="legal-brand">
          <span className="brand-tile">
            <BrandMark size={ICON_SIZE.xlarge} />
          </span>
          <span className="brand-name">BeepMyDevice</span>
        </Link>
        <Link to={ROUTES.LOGIN} className="btn btn-secondary btn-sm">
          Sign in
        </Link>
      </header>

      <main className="legal-shell-body">
        <Outlet />
      </main>
    </div>
  );
}
