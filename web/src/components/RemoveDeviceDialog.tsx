/**
 * Confirms removing one device (admin only, server-enforced). A refusal is
 * drawn here only, beside the action that failed. While the removal is in
 * flight nothing closes it, Escape and the backdrop included, so its outcome
 * can always be shown.
 */

import type {ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {Button, ErrorBanner} from '@/components/primitives';
import {COMMON_STRINGS, REMOVE_DEVICE_STRINGS as T} from '@/constants/strings';
import {useDevices} from '@/contexts/DeviceContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {useAsyncAction} from '@/hooks/useAsyncAction';
import type {Device} from '@/types/models';
import {deviceLabel} from '@/utils/format';

interface RemoveDeviceDialogProps {
  device: Device;
  onClose: () => void;
  /** Called once the device is gone, after the dialog's own close. */
  onRemoved?: () => void;
}

export function RemoveDeviceDialog({device, onClose, onRemoved}: RemoveDeviceDialogProps): ReactElement {
  const {remove} = useDevices();
  const errors = useApiErrors();
  const {busy, run} = useAsyncAction(errors.capture);

  const close = (): void => {
    if (!busy) {
      onClose();
    }
  };

  const confirm = async (): Promise<void> => {
    errors.clear();
    if (await run(() => remove(device.device_id))) {
      onClose();
      onRemoved?.();
    }
  };

  return (
    <Dialog
      title={T.TITLE}
      onClose={close}
      actions={
        <>
          <Button onClick={close} disabled={busy}>
            {COMMON_STRINGS.CANCEL}
          </Button>
          <Button variant="danger" onClick={() => void confirm()} disabled={busy}>
            {busy ? COMMON_STRINGS.REMOVING : COMMON_STRINGS.REMOVE}
          </Button>
        </>
      }
    >
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      <p>
        <strong>{deviceLabel(device)}</strong>
        {T.willStop}
      </p>
      <p className="dialog-note">{device.is_guest ? T.GUEST_NOTE : T.OWNER_NOTE}</p>
    </Dialog>
  );
}
