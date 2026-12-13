/**
 * The alerts that targeted one device, newest first, each with this device's
 * own outcome from `deliveries` (FEAT-005), not the alert's overall status:
 * an alert that reached the others but not this one reads as failed here.
 */

import type {ReactElement} from 'react';

import {Pager} from '@/components/Pager';
import {DeliveryStatusTag} from '@/components/primitives';
import {ALERT_STRINGS, DEVICE_DETAIL_STRINGS as T} from '@/constants/strings';
import type {Paged} from '@/types/api';
import type {AlertLog} from '@/types/models';
import {deliveryFor} from '@/utils/alerts';
import {timestamp} from '@/utils/format';

interface DeviceAlertHistoryProps {
  deviceId: string;
  history: Paged<AlertLog>;
  loaded: boolean;
  page: number;
  onPage: (page: number) => void;
}

function HistoryRow({alert, deviceId}: {alert: AlertLog; deviceId: string}): ReactElement {
  const delivery = deliveryFor(alert, deviceId);
  return (
    <li className="setting-row">
      <span>
        <span className="setting-name">{timestamp(alert.created_at)}</span>
        {delivery?.received_at != null && (
          <span className="setting-note">
            {ALERT_STRINGS.receivedAt(timestamp(delivery.received_at))}
          </span>
        )}
      </span>
      <span>
        {delivery === null ? (
          <span className="row-sub">{ALERT_STRINGS.LEGACY_DELIVERY}</span>
        ) : (
          <DeliveryStatusTag status={delivery.status} />
        )}
        {delivery?.error_code != null && <span className="banner-code"> ({delivery.error_code})</span>}
      </span>
    </li>
  );
}

export function DeviceAlertHistory({
  deviceId,
  history,
  loaded,
  page,
  onPage,
}: DeviceAlertHistoryProps): ReactElement {
  if (loaded && history.items.length === 0) {
    return <p className="setting-note">{T.HISTORY_EMPTY}</p>;
  }

  return (
    <>
      <ul className="delivery-list" aria-label={T.HISTORY_TITLE}>
        {history.items.map(alert => (
          <HistoryRow key={alert.alert_id} alert={alert} deviceId={deviceId} />
        ))}
      </ul>
      <Pager pagination={history.pagination} page={page} onPage={onPage} />
      <p className="setting-note">{T.HISTORY_NOTE}</p>
    </>
  );
}
