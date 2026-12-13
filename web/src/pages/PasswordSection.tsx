/** Settings › Password. The current password is required, so a stolen token alone cannot lock anyone out. */

import {useState} from 'react';
import type {FormEvent, ReactElement} from 'react';

import {Button, ErrorBanner, Field, PasswordInput} from '@/components/primitives';
import {COMMON_STRINGS, SETTINGS_STRINGS as T} from '@/constants/strings';
import {useApiErrors} from '@/hooks/useApiErrors';
import {useChangePassword} from '@/hooks/usePasswordActions';

/** One password input under its label and its error. */
function PasswordField({
  id,
  label,
  value,
  onChange,
  error,
  autoComplete = 'new-password',
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
  autoComplete?: 'current-password' | 'new-password';
}): ReactElement {
  return (
    <Field label={label} htmlFor={id} error={error}>
      <PasswordInput
        id={id}
        autoComplete={autoComplete}
        required
        invalid={error !== undefined}
        value={value}
        onChange={onChange}
      />
    </Field>
  );
}

export function PasswordSection(): ReactElement {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const errors = useApiErrors({fields: ['current_password', 'new_password']});
  const {busy, submit: change} = useChangePassword(errors.capture);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    setDone(false);
    setMismatch(next !== confirm);
    if (next === confirm && (await change(current, next))) {
      setDone(true);
      setCurrent('');
      setNext('');
      setConfirm('');
    }
  };

  return (
    <form className="panel settings-section" onSubmit={event => void submit(event)}>
      <h2 className="panel-title">{T.PASSWORD_TITLE}</h2>
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      {done && <p className="setting-note">{T.PASSWORD_UPDATED}</p>}
      <PasswordField
        id="current-password"
        label={T.CURRENT_PASSWORD}
        autoComplete="current-password"
        value={current}
        onChange={setCurrent}
        error={errors.fields.current_password}
      />
      <PasswordField
        id="new-password"
        label={T.NEW_PASSWORD}
        value={next}
        onChange={setNext}
        error={errors.fields.new_password}
      />
      <PasswordField
        id="confirm-password"
        label={T.CONFIRM_PASSWORD}
        value={confirm}
        onChange={setConfirm}
        error={mismatch ? COMMON_STRINGS.PASSWORD_MISMATCH : undefined}
      />
      <p className="setting-note">{T.PASSWORD_NOTE}</p>
      <div>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? T.UPDATING_PASSWORD : T.UPDATE_PASSWORD}
        </Button>
      </div>
    </form>
  );
}
