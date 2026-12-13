/** Sign in, create an account, or ask for a reset link: one card, three modes. */

import {useState} from 'react';
import type {FormEvent, ReactElement} from 'react';

import {BrandMark} from '@/components/Icon';
import {Button, ErrorBanner, Field, PasswordInput} from '@/components/primitives';
import {TermsConsent} from '@/components/TermsConsent';
import {useAuth} from '@/contexts/AuthContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {LEGAL, LEGAL_PATHS} from '@/legal/documents';
import * as authService from '@/services/auth.service';
import {AUTH_MARK_SIZE} from '@/utils/constants';

type Mode = 'login' | 'register' | 'forgot';

/** The request fields this form draws; a VAL_* error on any of them goes under it. */
const AUTH_FIELDS = ['email', 'password', 'terms_version'] as const;

const COPY: Record<Mode, {title: string; subtitle: string; submit: string}> = {
  login: {
    title: 'Sign in',
    subtitle: 'Manage the devices on your network.',
    submit: 'Sign in',
  },
  register: {
    title: 'Create account',
    subtitle: 'The first device you register claims the network.',
    submit: 'Create account',
  },
  forgot: {
    title: 'Reset password',
    subtitle: 'We will send a link to your email address.',
    submit: 'Send reset link',
  },
};

export function AuthPage(): ReactElement {
  const {signIn, signUp, notice} = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [hasAgreed, setAgreed] = useState(false);
  // The only screen that shows AUTH_* errors; elsewhere they end the session.
  const errors = useApiErrors({showAuthErrors: true, fields: AUTH_FIELDS});

  const copy = COPY[mode];

  const switchTo = (next: Mode): void => {
    setMode(next);
    setSent(false);
    setMismatch(false);
    setConfirm('');
    // Consent is per submission; never carry it across a mode switch.
    setAgreed(false);
    errors.clear();
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    setMismatch(false);

    // The server never sees the confirmation field.
    if (mode === 'register' && password !== confirm) {
      setMismatch(true);
      return;
    }

    setBusy(true);
    try {
      if (mode === 'login') {
        await signIn(email, password);
      } else if (mode === 'register') {
        await signUp(email, password);
      } else {
        await authService.forgotPassword(email);
        // The message must not confirm whether the address exists.
        setSent(true);
      }
    } catch (error) {
      errors.capture(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={event => void submit(event)}>
        <div style={{display: 'flex', alignItems: 'center', gap: 10}}>
          <span style={{color: 'var(--color-text)', display: 'flex'}}>
            <BrandMark size={AUTH_MARK_SIZE} />
          </span>
          <span className="brand-name" style={{fontSize: 18}}>
            BeepMyDevice
          </span>
        </div>

        <h1 style={{marginTop: 'var(--space-6)'}}>{copy.title}</h1>
        <p className="text-muted" style={{marginTop: 4, fontSize: 14}}>
          {copy.subtitle}
        </p>

        {notice !== null && (
          <p role="status" style={{marginTop: 'var(--space-4)'}}>
            {notice}
          </p>
        )}

        <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />

        {sent ? (
          <p style={{margin: 'var(--space-6) 0'}}>
            If that address has an account, a reset link is on its way.
          </p>
        ) : (
          <div className="auth-fields">
            <Field label="Email" htmlFor="email" error={errors.fields.email}>
              <input
                id="email"
                className={errors.fields.email !== undefined ? 'input input-invalid' : 'input'}
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={event => setEmail(event.target.value)}
              />
            </Field>

            {mode !== 'forgot' && (
              <Field label="Password" htmlFor="password" error={errors.fields.password}>
                <PasswordInput
                  id="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  invalid={errors.fields.password !== undefined}
                  value={password}
                  onChange={setPassword}
                />
              </Field>
            )}

            {mode === 'register' && (
              <>
                <Field
                  label="Confirm password"
                  htmlFor="confirm"
                  error={mismatch ? 'The two passwords do not match.' : undefined}
                >
                  <PasswordInput
                    id="confirm"
                    autoComplete="new-password"
                    required
                    invalid={mismatch}
                    value={confirm}
                    onChange={setConfirm}
                  />
                </Field>

                <TermsConsent
                  checked={hasAgreed}
                  onChange={setAgreed}
                  error={errors.fields.terms_version}
                />
              </>
            )}
          </div>
        )}

        {!sent && (
          <Button
            type="submit"
            variant="primary"
            className="btn-block"
            disabled={busy || (mode === 'register' && !hasAgreed)}
          >
            {busy ? 'Working…' : copy.submit}
          </Button>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginTop: 'var(--space-4)',
            fontSize: 13,
          }}
        >
          {mode === 'login' ? (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => switchTo('register')}>
                Create account
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => switchTo('forgot')}>
                Forgot password?
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={() => switchTo('login')}>
              Back to sign in
            </button>
          )}
        </div>

        <p className="auth-terms">
          <a href={LEGAL_PATHS.TERMS} className="consent-link">
            {LEGAL.documents.terms.title}
          </a>
          {' · '}
          <a href={LEGAL_PATHS.PRIVACY} className="consent-link">
            {LEGAL.documents.privacy.title}
          </a>
        </p>
      </form>
    </div>
  );
}
