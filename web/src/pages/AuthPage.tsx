/** Sign in, create an account, or ask for a reset link: one card, three modes. */

import type {ReactElement} from 'react';

import {AuthBrand, AuthHeading} from '@/components/AuthCard';
import {Button, ErrorBanner, Field, PasswordInput} from '@/components/primitives';
import {TermsConsent} from '@/components/TermsConsent';
import {AUTH_PAGE_STRINGS as T, COMMON_STRINGS, LEGAL_STRINGS} from '@/constants/strings';
import {useAuth} from '@/contexts/AuthContext';
import {useAuthForm} from '@/hooks/useAuthForm';
import type {AuthForm, AuthMode} from '@/hooks/useAuthForm';
import {LEGAL, LEGAL_PATHS} from '@/legal/documents';

const COPY: Record<AuthMode, {title: string; subtitle: string; submit: string}> = {
  login: {title: T.LOGIN_TITLE, subtitle: T.LOGIN_SUBTITLE, submit: T.LOGIN_SUBMIT},
  register: {title: T.REGISTER_TITLE, subtitle: T.REGISTER_SUBTITLE, submit: T.REGISTER_SUBMIT},
  forgot: {title: T.FORGOT_TITLE, subtitle: T.FORGOT_SUBTITLE, submit: T.FORGOT_SUBMIT},
};

export function AuthPage(): ReactElement {
  const {notice} = useAuth();
  const form = useAuthForm();
  const copy = COPY[form.mode];

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={event => void form.submit(event)}>
        <AuthBrand named />
        <AuthHeading title={copy.title} subtitle={copy.subtitle} />
        {notice !== null && (
          <p role="status" className="auth-notice">
            {notice}
          </p>
        )}
        <ErrorBanner errors={form.errors.banner} onDismiss={form.errors.dismissBanner} />

        {form.sent ? <p className="auth-message">{T.RESET_SENT}</p> : <AuthFields form={form} />}

        {!form.sent && (
          <Button
            type="submit"
            variant="primary"
            className="btn-block"
            disabled={form.busy || (form.mode === 'register' && !form.hasAgreed)}
          >
            {form.busy ? T.WORKING : copy.submit}
          </Button>
        )}

        <ModeLinks mode={form.mode} switchTo={form.switchTo} />
        {/* Sign-up already links both documents beside its checkbox. */}
        {form.mode !== 'register' && <LegalFooter />}
      </form>
    </div>
  );
}

function AuthFields({form}: {form: AuthForm}): ReactElement {
  const {errors, mode} = form;
  return (
    <div className="auth-fields">
      <Field label={T.EMAIL_LABEL} htmlFor="email" error={errors.fields.email}>
        <input
          id="email"
          className={errors.fields.email !== undefined ? 'input input-invalid' : 'input'}
          type="email"
          autoComplete="email"
          required
          value={form.email}
          onChange={event => form.setEmail(event.target.value)}
        />
      </Field>
      {mode !== 'forgot' && (
        <Field label={T.PASSWORD_LABEL} htmlFor="password" error={errors.fields.password}>
          <PasswordInput
            id="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            invalid={errors.fields.password !== undefined}
            value={form.password}
            onChange={form.setPassword}
          />
        </Field>
      )}
      {mode === 'register' && <RegisterFields form={form} />}
    </div>
  );
}

function RegisterFields({form}: {form: AuthForm}): ReactElement {
  return (
    <>
      <Field
        label={T.CONFIRM_LABEL}
        htmlFor="confirm"
        error={form.mismatch ? COMMON_STRINGS.PASSWORD_MISMATCH : undefined}
      >
        <PasswordInput
          id="confirm"
          autoComplete="new-password"
          required
          invalid={form.mismatch}
          value={form.confirm}
          onChange={form.setConfirm}
        />
      </Field>
      <TermsConsent
        checked={form.hasAgreed}
        onChange={form.setAgreed}
        error={form.errors.fields.terms_version}
      />
    </>
  );
}

function ModeLinks({mode, switchTo}: Pick<AuthForm, 'mode' | 'switchTo'>): ReactElement {
  return (
    <div className="auth-links">
      {mode === 'login' ? (
        <>
          <button type="button" className="btn btn-ghost" onClick={() => switchTo('register')}>
            {T.TO_REGISTER}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => switchTo('forgot')}>
            {T.TO_FORGOT}
          </button>
        </>
      ) : (
        <button type="button" className="btn btn-ghost" onClick={() => switchTo('login')}>
          {T.TO_LOGIN}
        </button>
      )}
    </div>
  );
}

function LegalFooter(): ReactElement {
  return (
    <p className="auth-terms">
      <a href={LEGAL_PATHS.TERMS} className="consent-link">
        {LEGAL.documents.terms.title}
      </a>
      {LEGAL_STRINGS.SEPARATOR}
      <a href={LEGAL_PATHS.PRIVACY} className="consent-link">
        {LEGAL.documents.privacy.title}
      </a>
    </p>
  );
}
