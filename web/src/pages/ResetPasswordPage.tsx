/**
 * The page a password-reset email links to: `/reset-password?token=…`.
 * Reachable signed in or out. A bad or used link (AUTH_003 on `token`) is a
 * message on this page, never a sign-out: see `isAuthError`.
 */

import {useState} from 'react';
import type {FormEvent, ReactElement} from 'react';
import {Link, useSearchParams} from 'react-router-dom';

import {BrandMark} from '@/components/Icon';
import {Button, ErrorBanner, Field, PasswordInput} from '@/components/primitives';
import {RESET_PASSWORD_STRINGS as T} from '@/constants/strings';
import {findFieldError, useApiErrors} from '@/hooks/useApiErrors';
import * as authService from '@/services/auth.service';
import {AUTH_MARK_SIZE, MIN_PASSWORD_LENGTH, ROUTES} from '@/utils/constants';

/** The request field the server names when the link itself is refused. */
const TOKEN_FIELD = 'token';

const MESSAGE_STYLE = {margin: 'var(--space-6) 0'} as const;

function SignInLink(): ReactElement {
  return (
    <Link to={ROUTES.LOGIN} className="btn btn-secondary btn-block">
      {T.TO_SIGN_IN}
    </Link>
  );
}

export function ResetPasswordPage(): ReactElement {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tooShort, setTooShort] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // A refused link (AUTH_003 on `token`) ends this page's form for good, so it
  // is held here rather than in a banner that closes itself.
  const [tokenError, setTokenError] = useState<string>();
  const errors = useApiErrors({showAuthErrors: true, fields: ['new_password']});

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    // Checked here too, so the single-use link is not spent on a form the server rejects.
    const short = password.length < MIN_PASSWORD_LENGTH;
    setTooShort(short);
    setMismatch(!short && password !== confirm);
    if (short || password !== confirm) {
      return;
    }

    setBusy(true);
    try {
      await authService.resetPassword(token, password);
      setDone(true);
    } catch (error) {
      const refused = findFieldError(error, TOKEN_FIELD);
      if (refused === undefined) {
        errors.capture(error);
      } else {
        setTokenError(refused.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const passwordError =
    errors.fields.new_password ?? (tooShort ? T.tooShort(MIN_PASSWORD_LENGTH) : undefined);

  let body: ReactElement;
  if (done) {
    body = (
      <p role="status" style={MESSAGE_STYLE}>
        {T.DONE}
      </p>
    );
  } else if (token === '' || tokenError !== undefined) {
    body = (
      <p role="alert" style={MESSAGE_STYLE}>
        {token === '' ? T.MISSING_TOKEN : `${tokenError} ${T.INVALID_TOKEN_HINT}`}
      </p>
    );
  } else {
    body = (
      <>
        <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
        <div className="auth-fields">
          <Field label={T.NEW_LABEL} htmlFor="new-password" error={passwordError}>
            <PasswordInput
              id="new-password"
              autoComplete="new-password"
              required
              invalid={passwordError !== undefined}
              value={password}
              onChange={setPassword}
            />
          </Field>
          <Field
            label={T.CONFIRM_LABEL}
            htmlFor="confirm-password"
            error={mismatch ? T.MISMATCH : undefined}
          >
            <PasswordInput
              id="confirm-password"
              autoComplete="new-password"
              required
              invalid={mismatch}
              value={confirm}
              onChange={setConfirm}
            />
          </Field>
        </div>
        <Button type="submit" variant="primary" className="btn-block" disabled={busy}>
          {busy ? T.WORKING : T.SUBMIT}
        </Button>
      </>
    );
  }

  const finished = done || token === '' || tokenError !== undefined;

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={event => void submit(event)}>
        <span style={{color: 'var(--color-text)', display: 'flex'}}>
          <BrandMark size={AUTH_MARK_SIZE} />
        </span>
        <h1 style={{marginTop: 'var(--space-6)'}}>{T.TITLE}</h1>
        {!finished && (
          <p className="text-muted" style={{marginTop: 4, fontSize: 14}}>
            {T.SUBTITLE}
          </p>
        )}
        {body}
        {finished && <SignInLink />}
      </form>
    </div>
  );
}
