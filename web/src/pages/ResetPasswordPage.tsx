/**
 * The page a password-reset email links to: `/reset-password?token=…`.
 * Reachable signed in or out. A bad or used link (AUTH_003 on `token`) is a
 * message on this page, never a sign-out: see `isAuthError`.
 */

import {useCallback, useState} from 'react';
import type {FormEvent, ReactElement} from 'react';
import {Link, useSearchParams} from 'react-router-dom';

import {AuthBrand, AuthHeading} from '@/components/AuthCard';
import {Button, ErrorBanner, Field, PasswordInput} from '@/components/primitives';
import {RESET_PASSWORD_STRINGS as T} from '@/constants/strings';
import {findFieldError, useApiErrors} from '@/hooks/useApiErrors';
import {useResetPassword} from '@/hooks/usePasswordActions';
import {MIN_PASSWORD_LENGTH, ROUTES} from '@/utils/constants';

/** The request field the server names when the link itself is refused. */
const TOKEN_FIELD = 'token';

export function ResetPasswordPage(): ReactElement {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [done, setDone] = useState(false);
  // A refused link (AUTH_003 on `token`) ends this page's form for good, so it
  // is held here rather than in a banner that closes itself.
  const [tokenError, setTokenError] = useState<string>();

  let body: ReactElement;
  if (done) {
    body = (
      <p role="status" className="auth-message">
        {T.DONE}
      </p>
    );
  } else if (token === '' || tokenError !== undefined) {
    body = (
      <p role="alert" className="auth-message">
        {token === '' ? T.MISSING_TOKEN : `${tokenError} ${T.INVALID_TOKEN_HINT}`}
      </p>
    );
  } else {
    body = <ResetForm token={token} onDone={() => setDone(true)} onRefused={setTokenError} />;
  }

  const finished = done || token === '' || tokenError !== undefined;

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <AuthBrand />
        <AuthHeading title={T.TITLE} subtitle={finished ? undefined : T.SUBTITLE} />
        {body}
        {finished && (
          <Link to={ROUTES.LOGIN} className="btn btn-secondary btn-block">
            {T.TO_SIGN_IN}
          </Link>
        )}
      </div>
    </div>
  );
}

function NewPasswordField({
  id,
  label,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}): ReactElement {
  return (
    <Field label={label} htmlFor={id} error={error}>
      <PasswordInput
        id={id}
        autoComplete="new-password"
        required
        invalid={error !== undefined}
        value={value}
        onChange={onChange}
      />
    </Field>
  );
}

interface ResetFormProps {
  token: string;
  onDone: () => void;
  /** The server refused the link itself, with this message. */
  onRefused: (message: string) => void;
}

function ResetForm({token, onDone, onRefused}: ResetFormProps): ReactElement {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tooShort, setTooShort] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const errors = useApiErrors({showAuthErrors: true, fields: ['new_password']});
  const {capture} = errors;
  const onError = useCallback(
    (error: unknown) => {
      const refused = findFieldError(error, TOKEN_FIELD);
      if (refused === undefined) {
        capture(error);
      } else {
        onRefused(refused.message);
      }
    },
    [capture, onRefused],
  );
  const {busy, submit: reset} = useResetPassword(onError);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    // Checked here too, so the single-use link is not spent on a form the server rejects.
    const short = password.length < MIN_PASSWORD_LENGTH;
    setTooShort(short);
    setMismatch(!short && password !== confirm);
    if (!short && password === confirm && (await reset(token, password))) {
      onDone();
    }
  };

  const passwordError =
    errors.fields.new_password ?? (tooShort ? T.tooShort(MIN_PASSWORD_LENGTH) : undefined);

  return (
    <form onSubmit={event => void submit(event)}>
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      <div className="auth-fields">
        <NewPasswordField
          id="new-password"
          label={T.NEW_LABEL}
          value={password}
          onChange={setPassword}
          error={passwordError}
        />
        <NewPasswordField
          id="confirm-password"
          label={T.CONFIRM_LABEL}
          value={confirm}
          onChange={setConfirm}
          error={mismatch ? T.MISMATCH : undefined}
        />
      </div>
      <Button type="submit" variant="primary" className="btn-block" disabled={busy}>
        {busy ? T.WORKING : T.SUBMIT}
      </Button>
    </form>
  );
}
