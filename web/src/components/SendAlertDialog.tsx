/**
 * The send-alert modal. Sound and Vibration save the *sender's* own
 * preferences (FEAT-006); nothing rides with the alert but its targets.
 *
 * A hand-picked selection over `MAX_ALERT_TARGETS` cannot be sent and says
 * why. The whole network goes out as no ids, which has no limit, and only on
 * an explicit choice: opening the dialog for the whole network (no initial
 * selection), or "Select all" on a network larger than the limit. On a smaller
 * network "Select all" still names every device. An empty selection is
 * nothing, not everything: clearing every tick disables Send, so it can never
 * turn into a whole-network alert by accident. A ticked device that stops
 * being alertable while the dialog is open drops out of the targets.
 */

import {useMemo, useState} from 'react';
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
import {ALERT_STRINGS} from '@/constants/strings';
import {useApiErrors} from '@/hooks/useApiErrors';
import * as alertService from '@/services/alert.service';
import type {SendSummary} from '@/services/alert.service';
import {isAlertable} from '@/services/device.service';
import * as authService from '@/services/auth.service';
import type {
  AlertStatus,
  Device,
  NotificationPreferences,
  NotificationPreferencesUpdate,
  SendAlertResult,
} from '@/types/models';
import {MAX_ALERT_TARGETS, SHORT_ID_LENGTH} from '@/utils/constants';
import {deviceLabel, deviceTypeLabel} from '@/utils/format';

interface SendAlertDialogProps {
  devices: Device[];
  initialSelection?: string[];
  preferences: NotificationPreferences | null;
  onPreferencesChange: (next: NotificationPreferences) => void;
  onClose: () => void;
}

export function SendAlertDialog({
  devices,
  initialSelection = [],
  preferences,
  onPreferencesChange,
  onClose,
}: SendAlertDialogProps): ReactElement {
  const reachable = useMemo(() => devices.filter(isAlertable), [devices]);
  const [selected, setSelected] = useState<Set<string>>(new Set(initialSelection));
  // Every device, sent as the whole network: opened that way, or "Select all" past the limit.
  const [wholeNetwork, setWholeNetwork] = useState(initialSelection.length === 0);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<SendAlertResult | null>(null);
  const errors = useApiErrors();

  // Only devices still alertable: one that turned UNKNOWN while the dialog was
  // open drops out, or the server would refuse the whole request for it.
  const targets = useMemo(() => {
    if (wholeNetwork) {
      return [];
    }
    const reachableIds = new Set(reachable.map(device => device.device_id));
    return [...selected].filter(deviceId => reachableIds.has(deviceId));
  }, [wholeNetwork, selected, reachable]);
  const allSelected =
    wholeNetwork || (reachable.length > 0 && targets.length === reachable.length);
  const isOverLimit = alertService.exceedsTargetLimit(targets);
  const nothingSelected = !wholeNetwork && targets.length === 0;

  const toggle = (deviceId: string): void => {
    // Unticking one device from "all" turns it into a hand-picked selection.
    const base = wholeNetwork ? reachable.map(device => device.device_id) : targets;
    const next = new Set(base);
    if (next.has(deviceId)) {
      next.delete(deviceId);
    } else {
      next.add(deviceId);
    }
    // Re-ticking the last device past the limit is "Select all" again: the
    // whole network, which has no limit, not an unsendable hand-picked list.
    if (next.size === reachable.length && alertService.exceedsTargetLimit([...next])) {
      setWholeNetwork(true);
      setSelected(new Set());
      return;
    }
    setWholeNetwork(false);
    setSelected(next);
  };

  const toggleAll = (): void => {
    if (allSelected) {
      setWholeNetwork(false);
      setSelected(new Set());
      return;
    }
    const everyId = reachable.map(device => device.device_id);
    const tooMany = alertService.exceedsTargetLimit(everyId);
    setWholeNetwork(tooMany);
    setSelected(tooMany ? new Set() : new Set(everyId));
  };

  const savePreference = async (patch: NotificationPreferencesUpdate): Promise<void> => {
    try {
      onPreferencesChange(await authService.updatePreferences(patch));
    } catch (error) {
      errors.capture(error);
    }
  };

  const send = async (): Promise<void> => {
    setSending(true);
    errors.clear();
    try {
      // No targets means "every device": only when wholeNetwork, as the button says.
      setResult(await alertService.sendAlert(targets));
    } catch (error) {
      errors.capture(error);
    } finally {
      setSending(false);
    }
  };

  if (result !== null) {
    return <SendResult result={result} onClose={onClose} />;
  }

  return (
    <Dialog
      title="Send alert"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void send()}
            disabled={sending || reachable.length === 0 || isOverLimit || nothingSelected}
          >
            {sending
              ? ALERT_STRINGS.SENDING
              : wholeNetwork
                ? ALERT_STRINGS.SEND_TO_NETWORK
                : ALERT_STRINGS.sendToCount(targets.length)}
          </Button>
        </>
      }
    >
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      {isOverLimit && (
        <p className="field-error" role="alert">
          {ALERT_STRINGS.tooManyTargets(MAX_ALERT_TARGETS)}
        </p>
      )}
      {wholeNetwork && (
        <p className="setting-note" role="status">
          {ALERT_STRINGS.wholeNetwork(reachable.length)}
        </p>
      )}

      {reachable.length === 0 ? (
        <p>{ALERT_STRINGS.NONE_ALERTABLE}</p>
      ) : (
        <>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              paddingBottom: 'var(--space-2)',
            }}
          >
            <Checkbox
              checked={allSelected}
              onChange={toggleAll}
              label={ALERT_STRINGS.SELECT_ALL_LABEL}
            />
            <span>{ALERT_STRINGS.SELECT_ALL}</span>
          </div>

          <div style={{display: 'flex', flexDirection: 'column'}}>
            {reachable.map(device => (
              <label
                key={device.device_id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-3)',
                  padding: 'var(--space-2) 0',
                  borderTop: 'var(--rule-row) solid var(--color-divider)',
                  cursor: 'pointer',
                }}
              >
                <Checkbox
                  checked={wholeNetwork || selected.has(device.device_id)}
                  onChange={() => toggle(device.device_id)}
                  label={`Alert ${deviceLabel(device)}`}
                />
                <span style={{flex: 1}}>
                  {deviceLabel(device)} {device.is_guest && <GuestTag />}
                  <span className="row-sub">{deviceTypeLabel(device.device_type)}</span>
                </span>
                <StatusTag status={device.status} />
              </label>
            ))}
          </div>

          <div className="hr" style={{margin: 'var(--space-4) 0 var(--space-3)'}} />

          {/* The sender's own preferences, saved immediately (FEAT-006). */}
          <div className="setting-row">
            <span>
              <span className="setting-name">{ALERT_STRINGS.SOUND_NAME}</span>
              <span className="setting-note">{ALERT_STRINGS.PREFERENCE_NOTE}</span>
            </span>
            <Toggle
              checked={preferences?.sound_enabled ?? true}
              onChange={next => void savePreference({sound_enabled: next})}
              label={ALERT_STRINGS.SOUND_LABEL}
              disabled={preferences === null}
            />
          </div>

          <div className="setting-row">
            <span>
              <span className="setting-name">{ALERT_STRINGS.VIBRATION_NAME}</span>
              <span className="setting-note">{ALERT_STRINGS.PREFERENCE_NOTE}</span>
            </span>
            <Toggle
              checked={preferences?.vibration_enabled ?? true}
              onChange={next => void savePreference({vibration_enabled: next})}
              label={ALERT_STRINGS.VIBRATION_LABEL}
              disabled={preferences === null}
            />
          </div>
        </>
      )}
    </Dialog>
  );
}

/**
 * The overall status, or, from an API older than FEAT-005 that omits it, the
 * same rule worked out from the targets: failed when none was reached.
 */
function overallStatus(result: SendAlertResult, summary: SendSummary): AlertStatus {
  if (result.status !== undefined) {
    return result.status;
  }
  return summary.reached === 0 ? 'FAILED' : 'SENT';
}

/** Titled by the overall status: the endpoint returns 200 even when no push went out. */
function resultTitle(result: SendAlertResult, summary: SendSummary): string {
  if (overallStatus(result, summary) !== 'FAILED') {
    return ALERT_STRINGS.RESULT_SENT;
  }
  return summary.total > 0 && summary.suppressed === summary.total
    ? ALERT_STRINGS.RESULT_ALL_SUPPRESSED
    : ALERT_STRINGS.RESULT_FAILED;
}

function SendResult({
  result,
  onClose,
}: {
  result: SendAlertResult;
  onClose: () => void;
}): ReactElement {
  const summary = alertService.summarizeSend(result);

  return (
    <Dialog
      title={resultTitle(result, summary)}
      onClose={onClose}
      actions={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <p style={{marginBottom: 'var(--space-3)'}}>
        Alert <code>{result.alert_id.slice(0, SHORT_ID_LENGTH)}</code> went to{' '}
        {summary.total === 1 ? '1 device' : `${summary.total} devices`}
        {summary.reached === summary.total
          ? '.'
          : `, reaching ${summary.reached} of ${summary.total}.`}
      </p>
      {summary.suppressed > 0 && (
        <p className="setting-note" role="status" style={{marginBottom: 'var(--space-3)'}}>
          {ALERT_STRINGS.suppressedNote(summary.suppressed)}
        </p>
      )}
      <table className="table">
        <thead>
          <tr>
            <th>Device</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {result.delivery_status.map(entry => (
            <tr key={entry.device_id}>
              <td>{entry.device_name ?? 'Unnamed device'}</td>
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
