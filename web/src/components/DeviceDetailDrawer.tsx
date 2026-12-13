/**
 * One device's details (FEAT-013), as the canvas's slide-out panel: what the
 * device is and how it last reported, its network, its own outcome in every
 * alert that targeted it, and the two actions. Send alert follows
 * `isAlertable` (only UNKNOWN blocks); Remove is drawn for the network's
 * admin only, the server refusing it to anyone else anyway (D12).
 */

import {useState} from 'react';
import type {ReactElement} from 'react';

import {DeviceAlertHistory} from '@/components/DeviceAlertHistory';
import {Dialog} from '@/components/Dialog';
import {RemoveDeviceDialog} from '@/components/RemoveDeviceDialog';
import {SendAlertDialog} from '@/components/SendAlertDialog';
import {
  Battery,
  Button,
  DetailRow,
  ErrorBanner,
  GuestTag,
  StatusTag,
} from '@/components/primitives';
import {COMMON_STRINGS, DASHBOARD_STRINGS, DEVICE_DETAIL_STRINGS as T} from '@/constants/strings';
import {useNetwork} from '@/contexts/NetworkContext';
import {useDeviceDetail} from '@/hooks/useDeviceDetail';
import type {DeviceDetailState} from '@/hooks/useDeviceDetail';
import type {Device} from '@/types/models';
import {SHORT_ID_LENGTH} from '@/utils/constants';
import {isAlertable} from '@/utils/devices';
import {deviceLabel, deviceTypeLabel, relativeTime, shortDate, timestamp} from '@/utils/format';
import {networkLabel} from '@/utils/network';

interface DeviceDetailDrawerProps {
  deviceId: string;
  onClose: () => void;
}

type Action = 'alert' | 'remove' | null;

export function DeviceDetailDrawer({deviceId, onClose}: DeviceDetailDrawerProps): ReactElement {
  const detail = useDeviceDetail(deviceId);
  const {network} = useNetwork();
  const [action, setAction] = useState<Action>(null);
  const {device} = detail;

  return (
    <>
      <Dialog title={T.TITLE} onClose={onClose} placement="side">
        <ErrorBanner errors={detail.errors} />
        {detail.gone && (
          <p className="setting-note" role="status">
            {T.GONE}
          </p>
        )}
        {!detail.gone && device === null && <p className="setting-note">{T.LOADING}</p>}
        {device !== null && (
          <>
            <DeviceFacts device={device} network={networkLabel(network)} />
            <DeviceActions
              device={device}
              canRemove={network?.is_admin === true}
              onAction={setAction}
            />
            <HistorySection detail={detail} deviceId={deviceId} />
          </>
        )}
      </Dialog>

      {device !== null && action === 'alert' && (
        <SendAlertDialog
          devices={[device]}
          initialSelection={[device.device_id]}
          onClose={() => setAction(null)}
          onSent={() => void detail.reloadHistory()}
        />
      )}
      {device !== null && action === 'remove' && (
        <RemoveDeviceDialog device={device} onClose={() => setAction(null)} onRemoved={onClose} />
      )}
    </>
  );
}

function DeviceFacts({device, network}: {device: Device; network: string}): ReactElement {
  return (
    <div className="detail-facts">
      <h3 className="detail-name">
        {deviceLabel(device)} {device.is_guest && <GuestTag />}
      </h3>
      <DetailRow label={T.STATUS}>
        <StatusTag status={device.status} />
      </DetailRow>
      <DetailRow label={T.LAST_HEARTBEAT}>
        <span title={device.last_heartbeat === null ? undefined : timestamp(device.last_heartbeat)}>
          {relativeTime(device.last_heartbeat)}
        </span>
      </DetailRow>
      <DetailRow label={T.BATTERY}>
        <Battery level={device.battery_level} />
      </DetailRow>
      <DetailRow label={T.TYPE}>{deviceTypeLabel(device.device_type)}</DetailRow>
      <DetailRow label={T.OS_VERSION}>{device.device_os_version ?? COMMON_STRINGS.NO_VALUE}</DetailRow>
      <DetailRow label={T.OWNER}>{device.is_guest ? T.OWNER_GUEST : T.OWNER_ACCOUNT}</DetailRow>
      <DetailRow label={T.NETWORK}>{network}</DetailRow>
      <DetailRow label={T.REGISTERED}>{shortDate(device.created_at)}</DetailRow>
      <DetailRow label={T.DEVICE_ID}>
        <code title={device.device_id}>{device.device_id.slice(0, SHORT_ID_LENGTH)}</code>
      </DetailRow>
    </div>
  );
}

function DeviceActions({
  device,
  canRemove,
  onAction,
}: {
  device: Device;
  canRemove: boolean;
  onAction: (action: Action) => void;
}): ReactElement {
  const alertable = isAlertable(device);
  return (
    <div className="button-row detail-actions">
      <Button
        variant="primary"
        icon="bell"
        disabled={!alertable}
        title={alertable ? undefined : DASHBOARD_STRINGS.NOT_ALERTABLE_HINT}
        onClick={() => onAction('alert')}
      >
        {COMMON_STRINGS.SEND_ALERT}
      </Button>
      {canRemove && (
        <Button variant="danger" icon="trash" onClick={() => onAction('remove')}>
          {COMMON_STRINGS.REMOVE}
        </Button>
      )}
    </div>
  );
}

function HistorySection({detail, deviceId}: {detail: DeviceDetailState; deviceId: string}): ReactElement {
  return (
    <>
      <p className="card-kicker detail-kicker">{T.HISTORY_TITLE}</p>
      <DeviceAlertHistory
        deviceId={deviceId}
        history={detail.history}
        loaded={detail.historyLoaded}
        page={detail.page}
        onPage={detail.setPage}
      />
    </>
  );
}
