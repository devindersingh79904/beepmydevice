/**
 * Settings → Members (decision D10). The admin removes a member; a member
 * leaves a network they joined. Both confirm first, since coming back takes a
 * new invite.
 */

import {useState} from 'react';
import type {ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {Button, ErrorBanner} from '@/components/primitives';
import {MEMBER_STRINGS as T} from '@/constants/strings';
import {useDevices} from '@/contexts/DeviceContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {useMembers} from '@/hooks/useMembers';
import type {Member, Membership} from '@/types/models';
import {shortDate} from '@/utils/format';

/** What the confirmation dialog is about to do. */
type Pending = {kind: 'remove'; member: Member} | {kind: 'leave'; membership: Membership};

function networkLabel(membership: Membership): string {
  return membership.network_name ?? T.NETWORK_FALLBACK;
}

function Row({
  name,
  note,
  action,
  onAction,
}: {
  name: string;
  note: string;
  action: string;
  onAction: () => void;
}): ReactElement {
  return (
    <div className="setting-row">
      <span>
        <span className="setting-name">{name}</span>
        <span className="setting-note">{note}</span>
      </span>
      <Button variant="danger" small onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

function ConfirmDialog({
  pending,
  busy,
  onConfirm,
  onClose,
}: {
  pending: Pending;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}): ReactElement {
  const removing = pending.kind === 'remove';
  const title = removing
    ? T.removeTitle(pending.member.email)
    : T.leaveTitle(networkLabel(pending.membership));
  const busyLabel = removing ? T.REMOVING : T.LEAVING;
  const action = removing ? T.REMOVE_BUTTON : T.LEAVE_BUTTON;

  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={busy}>
            {T.CANCEL}
          </Button>
          <Button variant="danger" onClick={onConfirm} disabled={busy}>
            {busy ? busyLabel : action}
          </Button>
        </>
      }
    >
      <p>{removing ? T.REMOVE_MESSAGE : T.LEAVE_MESSAGE}</p>
    </Dialog>
  );
}

export function MembersSection(): ReactElement {
  const errors = useApiErrors();
  const {refresh} = useDevices();
  const {members, memberships, removeMember, leave} = useMembers(errors.capture);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async (action: Pending): Promise<void> => {
    errors.clear();
    setBusy(true);
    const done =
      action.kind === 'remove'
        ? await removeMember(action.member.user_id)
        : await leave(action.membership.wifi_id);
    setBusy(false);
    setPending(null);
    // A removed member's devices leave the device list with them.
    if (done && action.kind === 'remove') {
      await refresh();
    }
  };

  return (
    <section className="panel settings-section">
      <h2 className="panel-title">{T.SECTION_TITLE}</h2>
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      <p className="setting-note">{T.INTRO}</p>

      <h3>{T.MEMBERS_HEADING}</h3>
      {members.length === 0 ? (
        <p className="setting-note">{T.NO_MEMBERS}</p>
      ) : (
        members.map(member => (
          <Row
            key={member.user_id}
            name={member.email}
            note={T.deviceCount(member.device_count)}
            action={T.REMOVE_BUTTON}
            onAction={() => setPending({kind: 'remove', member})}
          />
        ))
      )}

      <h3>{T.JOINED_HEADING}</h3>
      {memberships.length === 0 ? (
        <p className="setting-note">{T.NO_JOINED}</p>
      ) : (
        memberships.map(membership => (
          <Row
            key={membership.wifi_id}
            name={networkLabel(membership)}
            note={T.joinedOn(shortDate(membership.joined_at))}
            action={T.LEAVE_BUTTON}
            onAction={() => setPending({kind: 'leave', membership})}
          />
        ))
      )}

      {pending !== null && (
        <ConfirmDialog
          pending={pending}
          busy={busy}
          onConfirm={() => void confirm(pending)}
          onClose={() => setPending(null)}
        />
      )}
    </section>
  );
}
