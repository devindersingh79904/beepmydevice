/** The dashboard: summary tiles and the device table, derived only from fetched data. */

import {useMemo, useState} from 'react';
import type {ReactElement} from 'react';
import {Link} from 'react-router-dom';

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
import {DASHBOARD_STRINGS as T} from '@/constants/strings';
import {useDevices} from '@/contexts/DeviceContext';
import {useAlerts} from '@/hooks/useAlerts';
import {useDiscovered} from '@/hooks/useDiscovered';
import {usePreferences} from '@/hooks/usePreferences';
import {isAlertable} from '@/services/device.service';
import {sentToday} from '@/services/alert.service';
import {ACTIVITY_SAMPLE_SIZE, ROUTES} from '@/utils/constants';
import {deviceTypeLabel, relativeTime} from '@/utils/format';

const COLUMNS = 6;
const WIFI_COLUMNS = 5;

export function DashboardPage(): ReactElement {
  const {devices, loading, loaded, errors, live} = useDevices();
  const {alerts} = useAlerts(ACTIVITY_SAMPLE_SIZE);
  const {preferences, setPreferences} = usePreferences();
  const [alertTargets, setAlertTargets] = useState<string[] | null>(null);

  const alertable = useMemo(() => devices.filter(isAlertable).length, [devices]);
  const today = useMemo(() => sentToday(alerts), [alerts]);

  return (
    <>
      <ErrorBanner errors={errors} />

      <section className="stat-grid">
        {/* Counts alertable, not online: offline phones can still be beeped. */}
        <Stat
          label={T.ALERTABLE_LABEL}
          value={String(alertable)}
          note={
            devices.length === alertable
              ? T.ALERTABLE_ALL
              : T.alertableOthers(devices.length - alertable)
          }
          icon="smartphone"
        />
        <Stat
          label={T.ALERTS_TODAY_LABEL}
          value={String(today)}
          note={T.ALERTS_TODAY_NOTE}
          icon="bell"
          muted={today === 0}
        />
        {/* The API exposes no network name or signal, so this shows the feed state. */}
        <Stat
          label={T.FEED_LABEL}
          value={live ? T.FEED_LIVE : T.FEED_RECONNECTING}
          note={live ? T.FEED_LIVE_NOTE : T.FEED_RECONNECTING_NOTE}
          icon="wifi"
          muted={!live}
          small
        />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">{T.DEVICES_TITLE}</h2>
          <div style={{display: 'flex', gap: 'var(--space-2)'}}>
            <Link className="btn btn-ghost btn-sm" to={ROUTES.DEVICES}>
              {T.VIEW_ALL}
            </Link>
            <Button
              variant="primary"
              small
              icon="bell"
              disabled={alertable === 0}
              onClick={() => setAlertTargets([])}
            >
              {T.SEND_ALERT}
            </Button>
          </div>
        </div>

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

            {loading && !loaded ? (
              <SkeletonRows columns={COLUMNS} />
            ) : (
              <tbody>
                {devices.map(device => (
                  <tr key={device.device_id}>
                    <td>
                      <DeviceCell device={device} />
                    </td>
                    <td>{deviceTypeLabel(device.device_type)}</td>
                    <td>
                      <StatusTag status={device.status} />
                    </td>
                    <td>
                      <Battery level={device.battery_level} />
                    </td>
                    <td>{relativeTime(device.last_heartbeat)}</td>
                    <td>
                      <Button
                        variant="primary"
                        small
                        disabled={!isAlertable(device)}
                        onClick={() => setAlertTargets([device.device_id])}
                        title={isAlertable(device) ? undefined : T.NOT_ALERTABLE_HINT}
                      >
                        {T.SEND_ALERT}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>

        {loaded && devices.length === 0 && (
          <EmptyState title={T.NO_DEVICES_TITLE} body={T.NO_DEVICES_BODY} />
        )}
      </section>

      <WifiPanel />

      {alertTargets !== null && (
        <SendAlertDialog
          devices={devices}
          initialSelection={alertTargets}
          preferences={preferences}
          onPreferencesChange={setPreferences}
          onClose={() => setAlertTargets(null)}
        />
      )}
    </>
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
                  <td>{item.device_name ?? T.UNNAMED_DEVICE}</td>
                  <td>{item.device_type ?? T.UNKNOWN_TYPE}</td>
                  <td>{item.ip_address}</td>
                  <td>{relativeTime(item.last_seen)}</td>
                  <td>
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
