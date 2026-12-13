/**
 * Settings › WiFi networks (FEAT-009): the current network as the canvas draws
 * it, its name over its router MACs, with Rename for its admin. A member sees
 * the record but no Rename; the server refuses it to them anyway.
 */

import {useState} from 'react';
import type {FormEvent, ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {Icon} from '@/components/Icon';
import {Button, EmptyState, ErrorBanner, Field} from '@/components/primitives';
import {COMMON_STRINGS, NETWORK_STRINGS as T} from '@/constants/strings';
import {useNetwork} from '@/contexts/NetworkContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {useAsyncAction} from '@/hooks/useAsyncAction';
import type {NetworkRecord} from '@/types/models';
import {ICON_SIZE, NETWORK_NAME_MAX_LENGTH} from '@/utils/constants';
import {shortDate} from '@/utils/format';
import {networkLabel} from '@/utils/network';

export function NetworkSection(): ReactElement {
  const {network, loaded, errors} = useNetwork();
  const [renaming, setRenaming] = useState(false);

  return (
    <section className="panel settings-section">
      <h2 className="panel-title">{T.SECTION_TITLE}</h2>
      <ErrorBanner errors={errors} />
      {network !== null && <NetworkRow network={network} onRename={() => setRenaming(true)} />}
      {loaded && network === null && errors.length === 0 && (
        <EmptyState title={T.NONE_TITLE} body={T.NONE_BODY} />
      )}
      <p className="setting-note">{T.INTRO}</p>
      {renaming && network !== null && (
        <RenameDialog current={network.name ?? ''} onClose={() => setRenaming(false)} />
      )}
    </section>
  );
}

function NetworkRow({network, onRename}: {network: NetworkRecord; onRename: () => void}): ReactElement {
  const macs = network.bssids.join(T.MAC_SEPARATOR);
  return (
    <>
      <div className="setting-row network-row">
        <Icon name="wifi" size={ICON_SIZE.large} />
        <span className="network-text">
          <span className="setting-name">{networkLabel(network)}</span>
          {network.ssid !== null && network.name !== null && (
            <span className="setting-note">{T.ssid(network.ssid)}</span>
          )}
          <span className="setting-note">{macs === '' ? T.NO_ROUTER_MAC : T.routerMacs(macs)}</span>
          <span className="setting-note">
            {T.memberCount(network.member_count)} · {T.createdOn(shortDate(network.created_at))}
          </span>
        </span>
        {network.is_admin && (
          <Button variant="ghost" onClick={onRename}>
            {T.RENAME}
          </Button>
        )}
      </div>
      <p className="setting-note">{network.is_admin ? T.ROLE_ADMIN : T.ROLE_MEMBER}</p>
    </>
  );
}

const FORM_ID = 'rename-network-form';

function NameField({
  name,
  error,
  onChange,
}: {
  name: string;
  error: string | undefined;
  onChange: (value: string) => void;
}): ReactElement {
  return (
    <Field label={T.NAME_LABEL} htmlFor="network-name" error={error}>
      <input
        id="network-name"
        className={error !== undefined ? 'input input-invalid' : 'input'}
        value={name}
        maxLength={NETWORK_NAME_MAX_LENGTH}
        aria-invalid={error !== undefined}
        onChange={event => onChange(event.target.value)}
      />
    </Field>
  );
}

/** Name a network 1..NETWORK_NAME_MAX_LENGTH characters; the server checks it again (VAL_* on `name`). */
function RenameDialog({current, onClose}: {current: string; onClose: () => void}): ReactElement {
  const {rename} = useNetwork();
  const [name, setName] = useState(current);
  const [lengthError, setLengthError] = useState<string>();
  const errors = useApiErrors({fields: ['name']});
  const {busy, run} = useAsyncAction(errors.capture);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    const trimmed = name.trim();
    if (trimmed.length === 0 || trimmed.length > NETWORK_NAME_MAX_LENGTH) {
      setLengthError(T.nameLength);
      return;
    }
    if (await run(() => rename(trimmed))) {
      onClose();
    }
  };

  const fieldError = lengthError ?? errors.fields.name;
  // Not while saving, so the outcome is always shown.
  const close = (): void => {
    if (!busy) {
      onClose();
    }
  };

  return (
    <Dialog
      title={T.RENAME_TITLE}
      onClose={close}
      actions={
        <>
          <Button onClick={close} disabled={busy}>
            {COMMON_STRINGS.CANCEL}
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" disabled={busy}>
            {busy ? COMMON_STRINGS.SAVING : COMMON_STRINGS.SAVE}
          </Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={event => void submit(event)} noValidate>
        <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
        <NameField
          name={name}
          error={fieldError}
          onChange={value => {
            setName(value);
            setLengthError(undefined);
          }}
        />
      </form>
    </Dialog>
  );
}
