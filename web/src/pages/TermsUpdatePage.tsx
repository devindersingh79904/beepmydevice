/**
 * Blocks the dashboard until the signed-in user accepts the current Terms:
 * shown when the session's accepted version is not `TERMS_VERSION`, including
 * sessions stored before the version was recorded.
 */

import {useState} from 'react';
import type {FormEvent, ReactElement} from 'react';

import {BrandMark} from '@/components/Icon';
import {Button, ErrorBanner} from '@/components/primitives';
import {TermsConsent} from '@/components/TermsConsent';
import {TERMS_GATE_STRINGS as T} from '@/constants/strings';
import {useAuth} from '@/contexts/AuthContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {TERMS_VERSION} from '@/legal/documents';
import {AUTH_MARK_SIZE} from '@/utils/constants';

export function TermsUpdatePage(): ReactElement {
  const {acceptTerms, signOut} = useAuth();
  const [hasAgreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const errors = useApiErrors({fields: ['terms_version']});

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    setBusy(true);
    try {
      await acceptTerms();
    } catch (error) {
      errors.capture(error);
      setBusy(false);
    }
  };

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={event => void submit(event)}>
        <span style={{color: 'var(--color-text)', display: 'flex'}}>
          <BrandMark size={AUTH_MARK_SIZE} />
        </span>
        <h1 style={{marginTop: 'var(--space-6)'}}>{T.TITLE}</h1>
        <p className="text-muted" style={{marginTop: 4, fontSize: 14}}>
          {T.BODY}
        </p>
        <p className="text-muted" style={{marginTop: 4, fontSize: 12}}>
          {T.versionNote(TERMS_VERSION)}
        </p>

        <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />

        <div className="auth-fields">
          <TermsConsent
            checked={hasAgreed}
            onChange={setAgreed}
            error={errors.fields.terms_version}
          />
        </div>

        <Button type="submit" variant="primary" className="btn-block" disabled={busy || !hasAgreed}>
          {busy ? T.ACCEPTING : T.ACCEPT}
        </Button>
        <Button
          variant="ghost"
          className="btn-block"
          style={{marginTop: 'var(--space-3)'}}
          onClick={() => void signOut()}
        >
          {T.SIGN_OUT}
        </Button>
      </form>
    </div>
  );
}
