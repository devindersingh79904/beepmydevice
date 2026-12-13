/**
 * Settings → Invites. Joining a network you do not administer takes a code
 * from its admin; being on the same WiFi admits nobody. Issuing codes is the
 * admin's alone, as the API allows: a member sees only Join, gated on the
 * network record's `is_admin`, as Rename and guest Remove are.
 */

import {useState} from 'react';
import type {FormEvent, ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {Button, ErrorBanner, Field} from '@/components/primitives';
import {INVITE_STRINGS as T} from '@/constants/strings';
import {useNetwork} from '@/contexts/NetworkContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {useInvites} from '@/hooks/useInvites';
import {useJoinNetwork} from '@/hooks/useJoinNetwork';
import type {InviteCreated} from '@/types/models';
import {INVITE_CODE_LENGTH} from '@/utils/constants';
import {clockTime} from '@/utils/format';
import {normalizeInviteCode} from '@/utils/invites';
import {getLogger} from '@/utils/logger';

const logger = getLogger('invites');

/** The just-issued code; shown once, since only its hash is kept. */
function LatestCode({invite}: {invite: InviteCreated}): ReactElement {
  const [copied, setCopied] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(invite.code);
      setCopied(true);
    } catch {
      logger.warn('Clipboard unavailable; the code is still on screen');
    }
  };

  return (
    <div className="invite-code" data-testid="invite-latest">
      <span className="setting-note">{T.CODE_LABEL}</span>
      <strong className="invite-code-value">{invite.code}</strong>
      <span className="setting-note">{T.latestMeta(clockTime(invite.expires_at))}</span>
      <Button small icon={copied ? 'check' : undefined} onClick={() => void copy()}>
        {copied ? T.COPIED : T.COPY_BUTTON}
      </Button>
    </div>
  );
}

function CreateInvites(): ReactElement {
  const errors = useApiErrors();
  const {invites, latest, creating, create, revoke} = useInvites(errors.capture);

  return (
    <>
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      <div className="setting-row">
        <span>
          <span className="setting-name">{T.INVITE_NAME}</span>
          <span className="setting-note">{T.INVITE_NOTE}</span>
        </span>
        <Button variant="primary" disabled={creating} onClick={() => void create()}>
          {T.CREATE_BUTTON}
        </Button>
      </div>
      {latest !== null && <LatestCode invite={latest} />}

      <h3>{T.OPEN_HEADING}</h3>
      {invites.length === 0 ? (
        <p className="setting-note">{T.NO_OPEN}</p>
      ) : (
        invites.map(invite => (
          <div className="setting-row" key={invite.invite_id}>
            <span className="setting-name">{T.expiresAt(clockTime(invite.expires_at))}</span>
            <Button variant="danger" small onClick={() => void revoke(invite.invite_id)}>
              {T.REVOKE_BUTTON}
            </Button>
          </div>
        ))
      )}
    </>
  );
}

/** The warning before a code is redeemed: the caller's phones move (D12). */
function ConfirmJoin({
  busy,
  onConfirm,
  onClose,
}: {
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}): ReactElement {
  return (
    <Dialog
      title={T.CONFIRM_JOIN_TITLE}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={busy}>
            {T.CANCEL}
          </Button>
          <Button variant="primary" onClick={onConfirm} disabled={busy}>
            {busy ? T.JOINING : T.CONFIRM_JOIN_BUTTON}
          </Button>
        </>
      }
    >
      <p>{T.CONFIRM_JOIN_MESSAGE}</p>
    </Dialog>
  );
}

function CodeField({
  code,
  error,
  onChange,
}: {
  code: string;
  error: string | undefined;
  onChange: (value: string) => void;
}): ReactElement {
  return (
    <Field label={T.CODE_LABEL} htmlFor="join-code" error={error}>
      <input
        id="join-code"
        className={error !== undefined ? 'input input-invalid' : 'input'}
        value={code}
        placeholder={T.CODE_PLACEHOLDER}
        autoComplete="off"
        aria-invalid={error !== undefined}
        onChange={event => onChange(event.target.value)}
      />
    </Field>
  );
}

/** The code field and its submit; redeeming waits for the confirmation. */
function JoinNetwork(): ReactElement {
  // `code` is the request field; INVITE_001 is not VAL_*, so it is a banner.
  const errors = useApiErrors({fields: ['code']});
  const {busy, joined, join, reset} = useJoinNetwork(errors.capture);
  const [code, setCode] = useState('');
  const [lengthError, setLengthError] = useState<string>();
  const [confirming, setConfirming] = useState(false);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    errors.clear();
    reset();
    if (normalizeInviteCode(code).length !== INVITE_CODE_LENGTH) {
      setLengthError(T.CODE_LENGTH_ERROR);
      return;
    }
    setConfirming(true);
  };

  const redeem = async (): Promise<void> => {
    if (await join(code)) {
      setCode('');
    }
    setConfirming(false);
  };

  const fieldError = lengthError ?? errors.fields.code;

  return (
    <>
      <form onSubmit={submit} noValidate>
        <h3>{T.JOIN_HEADING}</h3>
        <p className="setting-note">{T.JOIN_NOTE}</p>
        <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
        <CodeField
          code={code}
          error={fieldError}
          onChange={value => {
            setCode(value);
            setLengthError(undefined);
          }}
        />
        <Button type="submit" disabled={busy}>
          {T.JOIN_BUTTON}
        </Button>
        {joined !== null && (
          <p className="setting-note" role="status">
            {T.joined(joined.network_name ?? T.NETWORK_FALLBACK)}
          </p>
        )}
      </form>
      {confirming && (
        <ConfirmJoin busy={busy} onConfirm={() => void redeem()} onClose={() => setConfirming(false)} />
      )}
    </>
  );
}

export function InvitesSection(): ReactElement {
  const isAdmin = useNetwork().network?.is_admin === true;
  return (
    <section className="panel settings-section">
      <h2 className="panel-title">{T.SECTION_TITLE}</h2>
      {isAdmin && (
        <>
          <CreateInvites />
          <div className="hr hr-tight" />
        </>
      )}
      <JoinNetwork />
    </section>
  );
}
