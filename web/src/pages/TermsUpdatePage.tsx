/**
 * Blocks the dashboard until the signed-in user accepts the current Terms:
 * shown when the session's accepted version is not `TERMS_VERSION`, including
 * sessions stored before the version was recorded.
 */

import {useState} from 'react';
import type {FormEvent, ReactElement} from 'react';

import {AuthBrand, AuthHeading} from '@/components/AuthCard';
import {Button, ErrorBanner} from '@/components/primitives';
import {TermsConsent} from '@/components/TermsConsent';
import {TERMS_GATE_STRINGS as T} from '@/constants/strings';
import {useAuth} from '@/contexts/AuthContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {useAsyncAction} from '@/hooks/useAsyncAction';
import {TERMS_VERSION} from '@/legal/documents';

export function TermsUpdatePage(): ReactElement {
  const {acceptTerms, signOut} = useAuth();
  const [hasAgreed, setAgreed] = useState(false);
  const errors = useApiErrors({fields: ['terms_version']});
  // On success the gate opens and this page unmounts.
  const {busy, run} = useAsyncAction(errors.capture);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    await run(acceptTerms);
  };

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={event => void submit(event)}>
        <AuthBrand />
        <AuthHeading title={T.TITLE} subtitle={T.BODY} />
        <p className="text-muted auth-version">{T.versionNote(TERMS_VERSION)}</p>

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
        <Button variant="ghost" className="btn-block auth-secondary" onClick={() => void signOut()}>
          {T.SIGN_OUT}
        </Button>
      </form>
    </div>
  );
}
