/**
 * The send-alert modal. Sound and Vibration save the *sender's* own
 * preferences (FEAT-006); nothing rides with the alert but its targets. Which
 * devices are targeted, and the whole-network rules, are `useAlertSelection`.
 * A hand-picked selection over `MAX_ALERT_TARGETS` cannot be sent and says
 * why; clearing every tick disables Send.
 */

import {useMemo} from 'react';
import type {ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {
  Button,
  Checkbox,
  DeliveryStatusTag,
  ErrorBanner,
  GuestTag,
  StatusTag,
  Toggle,
} from '@/components/primitives';
import {ALERT_STRINGS as T, COMMON_STRINGS, NOUNS} from '@/constants/strings';
import type {AlertSelection} from '@/hooks/useAlertSelection';
import {useAlertSelection} from '@/hooks/useAlertSelection';
import {useApiErrors} from '@/hooks/useApiErrors';
import {usePreferences} from '@/hooks/usePreferences';
import {useSendAlert} from '@/hooks/useSendAlert';
import type {Device, NotificationPreferencesUpdate, SendAlertResult} from '@/types/models';
import {overallStatus, summarizeSend} from '@/utils/alerts';
import type {SendSummary} from '@/utils/alerts';
import {MAX_ALERT_TARGETS, SHORT_ID_LENGTH} from '@/utils/constants';
import {isAlertable} from '@/utils/devices';
import {count, deviceLabel, deviceTypeLabel} from '@/utils/format';

interface SendAlertDialogProps {
  devices: Device[];
  initialSelection?: string[];
  onClose: () => void;
  /** Called once a send has an answer, e.g. to reload a history. */
  onSent?: () => void;
}

function sendLabel(sending: boolean, selection: AlertSelection): string {
  if (sending) {
    return T.SENDING;
  }
  return selection.wholeNetwork ? T.SEND_TO_NETWORK : T.sendToCount(selection.targets.length);
}

export function SendAlertDialog({
  devices,
  initialSelection = [],
  onClose,
  onSent,
}: SendAlertDialogProps): ReactElement {
  const reachable = useMemo(() => devices.filter(isAlertable), [devices]);
  const selection = useAlertSelection(reachable, initialSelection);
  const errors = useApiErrors();
  const {sending, result, send} = useSendAlert(errors.capture);

  const submit = async (): Promise<void> => {
    errors.clear();
    // No targets means "every device": only when wholeNetwork, as the button says.
    if (await send(selection.targets)) {
      onSent?.();
    }
  };

  if (result !== null) {
    return <SendResult result={result} onClose={onClose} />;
  }

  const blocked =
    sending || reachable.length === 0 || selection.isOverLimit || selection.nothingSelected;

  return (
    <Dialog
      title={T.DIALOG_TITLE}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={sending}>
            {COMMON_STRINGS.CANCEL}
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={blocked}>
            {sendLabel(sending, selection)}
          </Button>
        </>
      }
    >
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      <SelectionNotes selection={selection} reachable={reachable.length} />

      {reachable.length === 0 ? (
        <p>{T.NONE_ALERTABLE}</p>
      ) : (
        <>
          <TargetList reachable={reachable} selection={selection} />
          <div className="hr hr-spaced" />
          <SenderPreferences onError={errors.capture} />
        </>
      )}
    </Dialog>
  );
}

/** Why Send is disabled past the limit, or that this goes to the whole network. */
function SelectionNotes({
  selection,
  reachable,
}: {
  selection: AlertSelection;
  reachable: number;
}): ReactElement {
  return (
    <>
      {selection.isOverLimit && (
        <p className="field-error" role="alert">
          {T.tooManyTargets(MAX_ALERT_TARGETS)}
        </p>
      )}
      {selection.wholeNetwork && (
        <p className="setting-note" role="status">
          {T.wholeNetwork(reachable)}
        </p>
      )}
    </>
  );
}

function TargetList({
  reachable,
  selection,
}: {
  reachable: Device[];
  selection: AlertSelection;
}): ReactElement {
  return (
    <>
      <div className="target-all">
        <Checkbox
          checked={selection.allSelected}
          onChange={selection.toggleAll}
          label={T.SELECT_ALL_LABEL}
        />
        <span>{T.SELECT_ALL}</span>
      </div>

      <div className="target-list">
        {reachable.map(device => (
          <label key={device.device_id} className="target-row">
            <Checkbox
              checked={selection.isTicked(device.device_id)}
              onChange={() => selection.toggle(device.device_id)}
              label={T.alertDevice(deviceLabel(device))}
            />
            <span className="target-name">
              {deviceLabel(device)} {device.is_guest && <GuestTag />}
              <span className="row-sub">{deviceTypeLabel(device.device_type)}</span>
            </span>
            <StatusTag status={device.status} />
          </label>
        ))}
      </div>
    </>
  );
}

/** The sender's own preferences, saved immediately (FEAT-006). */
function SenderPreferences({onError}: {onError: (error: unknown) => void}): ReactElement {
  const {preferences, save} = usePreferences();

  const update = (patch: NotificationPreferencesUpdate): void => {
    save(patch).catch(onError);
  };

  return (
    <>
      <div className="setting-row">
        <span>
          <span className="setting-name">{T.SOUND_NAME}</span>
          <span className="setting-note">{T.PREFERENCE_NOTE}</span>
        </span>
        <Toggle
          checked={preferences?.sound_enabled ?? true}
          onChange={next => update({sound_enabled: next})}
          label={T.SOUND_LABEL}
          disabled={preferences === null}
        />
      </div>

      <div className="setting-row">
        <span>
          <span className="setting-name">{T.VIBRATION_NAME}</span>
          <span className="setting-note">{T.PREFERENCE_NOTE}</span>
        </span>
        <Toggle
          checked={preferences?.vibration_enabled ?? true}
          onChange={next => update({vibration_enabled: next})}
          label={T.VIBRATION_LABEL}
          disabled={preferences === null}
        />
      </div>
    </>
  );
}

/** Titled by the overall status: the endpoint returns 200 even when no push went out. */
function resultTitle(result: SendAlertResult, summary: SendSummary): string {
  if (overallStatus(result, summary) !== 'FAILED') {
    return T.RESULT_SENT;
  }
  return summary.total > 0 && summary.suppressed === summary.total
    ? T.RESULT_ALL_SUPPRESSED
    : T.RESULT_FAILED;
}

function SendResult({
  result,
  onClose,
}: {
  result: SendAlertResult;
  onClose: () => void;
}): ReactElement {
  const summary = summarizeSend(result);
  const reachedAll = summary.reached === summary.total;

  return (
    <Dialog
      title={resultTitle(result, summary)}
      onClose={onClose}
      actions={
        <Button variant="primary" onClick={onClose}>
          {COMMON_STRINGS.DONE}
        </Button>
      }
    >
      <p className="dialog-lead">
        {T.RESULT_ALERT} <code>{result.alert_id.slice(0, SHORT_ID_LENGTH)}</code>
        {T.wentTo(count(summary.total, NOUNS.DEVICE))}
        {reachedAll ? T.REACHED_ALL : T.reachedSome(summary.reached, summary.total)}
      </p>
      {summary.suppressed > 0 && (
        <p className="setting-note dialog-lead" role="status">
          {T.suppressedNote(summary.suppressed)}
        </p>
      )}
      <table className="table">
        <thead>
          <tr>
            <th>{T.RESULT_COLUMN_DEVICE}</th>
            <th>{T.RESULT_COLUMN_RESULT}</th>
          </tr>
        </thead>
        <tbody>
          {result.delivery_status.map(entry => (
            <tr key={entry.device_id}>
              <td>{entry.device_name ?? COMMON_STRINGS.UNNAMED_DEVICE}</td>
              <td>
                <DeliveryStatusTag status={entry.status} />
                {entry.error_code !== null && (
                  <span className="banner-code"> ({entry.error_code})</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
