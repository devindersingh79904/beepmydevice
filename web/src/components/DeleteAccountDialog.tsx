/**
 * Settings › Account › Delete account. Confirms with the password; a wrong one
 * (AUTH_001) is shown in the banner and does not sign out. On
 * success the session is gone and the sign-in screen says why.
 */

import {useState} from 'react';
import type {FormEvent, ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {Button, ErrorBanner, Field, PasswordInput} from '@/components/primitives';
import {DELETE_ACCOUNT_STRINGS as T} from '@/constants/strings';
import {useAuth} from '@/contexts/AuthContext';
import {useApiErrors} from '@/hooks/useApiErrors';

const FORM_ID = 'delete-account-form';

export function DeleteAccountDialog({onClose}: {onClose: () => void}): ReactElement {
  const {deleteAccount} = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // AUTH_001 here is a wrong password, shown in the banner (it is not VAL_*);
  // `password` is listed for VAL_* errors.
  const errors = useApiErrors({showAuthErrors: true, fields: ['password']});

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    setBusy(true);
    try {
      // On success this unmounts with the rest of the signed-in tree.
      await deleteAccount(password);
    } catch (error) {
      errors.capture(error);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={T.TITLE}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={busy}>
            {T.CANCEL}
          </Button>
          <Button type="submit" form={FORM_ID} variant="danger" disabled={busy || password === ''}>
            {busy ? T.DELETING : T.CONFIRM}
          </Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={event => void submit(event)}>
        <p>{T.INTRO}</p>
        <ul>
          {T.ITEMS.map(item => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p>{T.IRREVERSIBLE}</p>

        <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />

        <Field label={T.PASSWORD_LABEL} htmlFor="delete-password" error={errors.fields.password}>
          <PasswordInput
            id="delete-password"
            autoComplete="current-password"
            required
            invalid={errors.fields.password !== undefined}
            value={password}
            onChange={setPassword}
          />
        </Field>
      </form>
    </Dialog>
  );
}
