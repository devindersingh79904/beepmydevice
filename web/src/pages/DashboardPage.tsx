/** The dashboard: summary tiles and the device table, derived only from fetched data. */

import {useMemo, useState} from 'react';
import type {ReactElement} from 'react';
import {Link} from 'react-router-dom';

import {DeviceDetailDrawer} from '@/components/DeviceDetailDrawer';
import {SendAlertDialog} from '@/components/SendAlertDialog';
import {
  Battery,
  Button,
  DeviceCell,
  EmptyState,
  ErrorBanner,
  SkeletonRows,
  Stat,
  StatusTag,
} from '@/components/primitives';
import {DASHBOARD_STRINGS as T, DEVICES_STRINGS} from '@/constants/strings';
import {useDevices} from '@/contexts/DeviceContext';
import {useNetwork} from '@/contexts/NetworkContext';
import {useAlerts} from '@/hooks/useAlerts';
import {useDiscovered} from '@/hooks/useDiscovered';
import type {Device} from '@/types/models';
import {sentToday} from '@/utils/alerts';
import {ACTIVITY_SAMPLE_SIZE, ROUTES} from '@/utils/constants';
import {isAlertable} from '@/utils/devices';
import {deviceLabel, deviceTypeLabel, relativeTime} from '@/utils/format';
import {networkLabel} from '@/utils/network';

const COLUMNS = 6;
const WIFI_COLUMNS = 5;

type Opened = {kind: 'alert'; targets: string[]} | {kind: 'details'; deviceId: string};

export function DashboardPage(): ReactElement {
  const {devices, loading, loaded, errors} = useDevices();
  const [opened, setOpened] = useState<Opened | null>(null);
  const alertable = useMemo(() => devices.filter(isAlertable).length, [devices]);
  const close = (): void => setOpened(null);

  return (
    <>
      <ErrorBanner errors={errors} />
      <StatTiles alertable={alertable} total={devices.length} />

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">{T.DEVICES_TITLE}</h2>
          <div className="button-row">
            <Link className="btn btn-ghost btn-sm" to={ROUTES.DEVICES}>
              {T.VIEW_ALL}
            </Link>
            <Button
              variant="primary"
              small
              icon="bell"
              disabled={alertable === 0}
              onClick={() => setOpened({kind: 'alert', targets: []})}
            >
              {T.SEND_ALERT}
            </Button>
          </div>
        </div>
        <DeviceTable devices={devices} loading={loading && !loaded} onOpen={setOpened} />
        {loaded && devices.length === 0 && (
          <EmptyState title={T.NO_DEVICES_TITLE} body={T.NO_DEVICES_BODY} />
        )}
      </section>

      <WifiPanel />

      {opened?.kind === 'alert' && (
        <SendAlertDialog devices={devices} initialSelection={opened.targets} onClose={close} />
      )}
      {opened?.kind === 'details' && <DeviceDetailDrawer deviceId={opened.deviceId} onClose={close} />}
    </>
  );
}

function feedNote(live: boolean, superseded: boolean): string {
  if (superseded) {
    return T.FEED_PAUSED_NOTE;
  }
  return live ? T.FEED_LIVE_NOTE : T.FEED_RECONNECTING_NOTE;
}

/** Alertable, not online: offline phones can still be beeped. The third is the canvas's WiFi tile. */
function StatTiles({alertable, total}: {alertable: number; total: number}): ReactElement {
  const {live, superseded} = useDevices();
  const {network} = useNetwork();
  const {alerts} = useAlerts(ACTIVITY_SAMPLE_SIZE);
  const today = useMemo(() => sentToday(alerts), [alerts]);

  return (
    <section className="stat-grid">
      <Stat
        label={T.ALERTABLE_LABEL}
        value={String(alertable)}
        note={total === alertable ? T.ALERTABLE_ALL : T.alertableOthers(total - alertable)}
        icon="smartphone"
      />
      <Stat
        label={T.ALERTS_TODAY_LABEL}
        value={String(today)}
        note={T.ALERTS_TODAY_NOTE}
        icon="bell"
        muted={today === 0}
      />
      <Stat
        label={T.NETWORK_LABEL}
        value={networkLabel(network)}
        note={feedNote(live, superseded)}
        icon="wifi"
        muted={!live}
        small
      />
    </section>
  );
}

function DeviceTable({
  devices,
  loading,
  onOpen,
}: {
  devices: Device[];
  loading: boolean;
  onOpen: (opened: Opened) => void;
}): ReactElement {
  return (
    <div className="table-scroll">
      <table className="table">
        <thead>
          <tr>
            <th>{T.COLUMN_DEVICE}</th>
            <th>{T.COLUMN_TYPE}</th>
            <th>{T.COLUMN_STATUS}</th>
            <th>{T.COLUMN_BATTERY}</th>
            <th>{T.COLUMN_LAST_SEEN}</th>
            <th>{T.COLUMN_ACTIONS}</th>
          </tr>
        </thead>
        {loading ? (
          <SkeletonRows columns={COLUMNS} />
        ) : (
          <tbody>
            {devices.map(device => (
              <DeviceRow key={device.device_id} device={device} onOpen={onOpen} />
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

function DeviceRow({device, onOpen}: {device: Device; onOpen: (opened: Opened) => void}): ReactElement {
  const alertable = isAlertable(device);
  return (
    <tr>
      <td data-label={T.COLUMN_DEVICE}>
        <DeviceCell device={device} />
      </td>
      <td data-label={T.COLUMN_TYPE}>{deviceTypeLabel(device.device_type)}</td>
      <td data-label={T.COLUMN_STATUS}>
        <StatusTag status={device.status} />
      </td>
      <td data-label={T.COLUMN_BATTERY}>
        <Battery level={device.battery_level} />
      </td>
      <td data-label={T.COLUMN_LAST_SEEN}>{relativeTime(device.last_heartbeat)}</td>
      <td data-label={T.COLUMN_ACTIONS}>
        <div className="button-row">
          <Button
            variant="primary"
            small
            disabled={!alertable}
            onClick={() => onOpen({kind: 'alert', targets: [device.device_id]})}
            title={alertable ? undefined : T.NOT_ALERTABLE_HINT}
          >
            {T.SEND_ALERT}
          </Button>
          <Button
            variant="ghost"
            small
            onClick={() => onOpen({kind: 'details', deviceId: device.device_id})}
            aria-label={DEVICES_STRINGS.detailsLabel(deviceLabel(device))}
          >
            {DEVICES_STRINGS.DETAILS}
          </Button>
        </div>
      </td>
    </tr>
  );
}

/* --- devices on your WiFi ----------------------------------------------- */

/**
 * What a phone discovered on this network and is not a registered device
 * (FE-006): each registered device appears once, in Your devices above. No
 * Scan button: a browser cannot scan; the mobile app does.
 */
function WifiPanel(): ReactElement {
  const {discovered, loading, loaded, errors, ignore} = useDiscovered();

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">{T.WIFI_TITLE}</h2>
      </div>
      <p className="panel-note">{T.WIFI_INTRO}</p>
      <ErrorBanner errors={errors} />
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>{T.COLUMN_DEVICE}</th>
              <th>{T.COLUMN_TYPE}</th>
              <th>{T.COLUMN_ADDRESS}</th>
              <th>{T.COLUMN_LAST_SEEN}</th>
              <th>{T.COLUMN_ACTIONS}</th>
            </tr>
          </thead>
          {loading && !loaded ? (
            <SkeletonRows columns={WIFI_COLUMNS} />
          ) : (
            <tbody>
              {discovered.map(item => (
                <tr key={item.discovered_id}>
                  <td data-label={T.COLUMN_DEVICE}>{item.device_name ?? T.UNNAMED_DEVICE}</td>
                  <td data-label={T.COLUMN_TYPE}>{item.device_type ?? T.UNKNOWN_TYPE}</td>
                  <td data-label={T.COLUMN_ADDRESS}>{item.ip_address}</td>
                  <td data-label={T.COLUMN_LAST_SEEN}>{relativeTime(item.last_seen)}</td>
                  <td data-label={T.COLUMN_ACTIONS}>
                    <Button variant="ghost" small onClick={() => void ignore(item.discovered_id)}>
                      {T.IGNORE}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </div>
      {loaded && discovered.length === 0 && (
        <EmptyState title={T.NOTHING_SCANNED_TITLE} body={T.NOTHING_SCANNED_BODY} />
      )}
      <p className="panel-note">{T.DISCOVERY_NOTE}</p>
    </section>
  );
}
