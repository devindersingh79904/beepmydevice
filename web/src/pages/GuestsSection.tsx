/**
 * Settings › Manage guests: devices that joined with an invite code and no
 * account. Remove is drawn for the network's admin only, as the server allows.
 */

import {useMemo} from 'react';
import type {ReactElement} from 'react';

import {Button, ErrorBanner, GuestTag, StatusTag} from '@/components/primitives';
import {COMMON_STRINGS, SETTINGS_STRINGS as T} from '@/constants/strings';
import {useDevices} from '@/contexts/DeviceContext';
import {useNetwork} from '@/contexts/NetworkContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {useAsyncAction} from '@/hooks/useAsyncAction';
import {deviceLabel, relativeTime} from '@/utils/format';

export function GuestsSection(): ReactElement {
  const {devices, remove} = useDevices();
  const canRemove = useNetwork().network?.is_admin === true;
  const errors = useApiErrors();
  const {run} = useAsyncAction(errors.capture);
  const guests = useMemo(() => devices.filter(device => device.is_guest), [devices]);

  const drop = (deviceId: string): void => {
    errors.clear();
    void run(() => remove(deviceId));
  };

  return (
    <section className="panel settings-section">
      <h2 className="panel-title">{T.GUESTS_TITLE}</h2>
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      {guests.length === 0 ? (
        <p className="setting-note">{T.NO_GUESTS}</p>
      ) : (
        guests.map(guest => (
          <div className="setting-row" key={guest.device_id}>
            <span>
              <span className="setting-name">
                {deviceLabel(guest)} <GuestTag />
              </span>
              <span className="setting-note">{T.lastHeartbeat(relativeTime(guest.last_heartbeat))}</span>
            </span>
            <span className="button-row">
              <StatusTag status={guest.status} />
              {canRemove && (
                <Button variant="danger" small icon="trash" onClick={() => drop(guest.device_id)}>
                  {COMMON_STRINGS.REMOVE}
                </Button>
              )}
            </span>
          </div>
        ))
      )}
      <p className="setting-note">{T.GUESTS_NOTE}</p>
    </section>
  );
}
