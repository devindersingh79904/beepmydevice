/** The "I accept the Terms and the Privacy Policy" box, on sign-up and on the updated-Terms screen. */

import type {ReactElement} from 'react';

import {Checkbox} from '@/components/primitives';
import {LEGAL_STRINGS as T} from '@/constants/strings';
import {LEGAL, LEGAL_PATHS} from '@/legal/documents';

const TERMS = LEGAL.documents.terms.title;
const PRIVACY = LEGAL.documents.privacy.title;

/** The static page, in a new tab so a half-filled form survives. */
function DocumentLink({href, title}: {href: string; title: string}): ReactElement {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="consent-link">
      {title}
      <span className="sr-only"> {T.OPENS_IN_NEW_TAB}</span>
    </a>
  );
}

interface TermsConsentProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The server's message for `terms_version` (VAL_005), if any. */
  error?: string;
}

export function TermsConsent({checked, onChange, error}: TermsConsentProps): ReactElement {
  return (
    <div>
      <div className="consent">
        <Checkbox
          checked={checked}
          onChange={onChange}
          label={T.acceptLabel(TERMS, PRIVACY)}
          tone="accent"
        />
        <span>
          {T.ACCEPT_PREFIX} <DocumentLink href={LEGAL_PATHS.TERMS} title={TERMS} /> {T.AND}{' '}
          <DocumentLink href={LEGAL_PATHS.PRIVACY} title={PRIVACY} />
        </span>
      </div>
      {error !== undefined && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
