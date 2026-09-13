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
import {useDevices} from '@/contexts/DeviceContext';
import {useAlerts} from '@/hooks/useAlerts';
import {useDiscovered} from '@/hooks/useDiscovered';
import {usePreferences} from '@/hooks/usePreferences';
import {isAlertable} from '@/services/device.service';
import {sentToday} from '@/services/alert.service';
import {ACTIVITY_SAMPLE_SIZE, ROUTES} from '@/utils/constants';
import {deviceTypeLabel, relativeTime} from '@/utils/format';

const COLUMNS = 6;
const WIFI_COLUMNS = 6;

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
          label="Can be alerted"
          value={String(alertable)}
          note={
            devices.length === alertable
              ? 'Every device on this network'
              : `${devices.length - alertable} on another network`
          }
          icon="smartphone"
        />
        <Stat
          label="Alerts today"
          value={String(today)}
          note="Since midnight"
          icon="bell"
          muted={today === 0}
        />
        {/* The API exposes no network name or signal, so this shows the feed state. */}
        <Stat
          label="Status feed"
          value={live ? 'Live' : 'Reconnecting'}
          note={live ? 'Device status is up to date' : 'Showing the last known state'}
          icon="wifi"
          muted={!live}
          small
        />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">Your devices</h2>
          <div style={{display: 'flex', gap: 'var(--space-2)'}}>
            <Link className="btn btn-ghost btn-sm" to={ROUTES.DEVICES}>
              View all
            </Link>
            <Button
              variant="primary"
              small
              icon="bell"
              disabled={alertable === 0}
              onClick={() => setAlertTargets([])}
            >
              Send alert
            </Button>
          </div>
        </div>

        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Device</th>
                <th>Type</th>
                <th>Status</th>
                <th>Battery</th>
                <th>Last seen</th>
                <th>Actions</th>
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
                        title={
                          isAlertable(device)
                            ? undefined
                            : 'This device has not sent a heartbeat recently'
                        }
                      >
                        Send alert
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>

        {loaded && devices.length === 0 && (
          <EmptyState
            title="No devices found"
            body="Register your first device using the mobile app — a browser cannot join a WiFi alert group on its own."
          />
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

type RegistrationFilter = 'all' | 'registered' | 'unregistered';

const FILTERS: readonly {key: RegistrationFilter; label: string}[] = [
  {key: 'all', label: 'All'},
  {key: 'registered', label: 'Registered'},
  {key: 'unregistered', label: 'Unregistered'},
];

/**
 * Registered devices plus what a phone discovered on this network, kept
 * distinct. No Scan button: a browser cannot scan; the mobile app does.
 */
function WifiPanel(): ReactElement {
  const {devices} = useDevices();
  const {discovered, loading, loaded, errors, ignore} = useDiscovered();
  const [filter, setFilter] = useState<RegistrationFilter>('all');

  const showRegistered = filter !== 'unregistered';
  const showUnregistered = filter !== 'registered';
  const total = devices.length + discovered.length;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">Devices on your WiFi</h2>
        <div className="seg">
          {FILTERS.map(option => (
            <button
              key={option.key}
              type="button"
              aria-pressed={filter === option.key}
              onClick={() => setFilter(option.key)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <ErrorBanner errors={errors} />

      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Device</th>
              <th>Type</th>
              <th>Address</th>
              <th>Registration</th>
              <th>Last seen</th>
              <th>Actions</th>
            </tr>
          </thead>

          {loading && !loaded ? (
            <SkeletonRows columns={WIFI_COLUMNS} />
          ) : (
            <tbody>
              {showRegistered &&
                devices.map(device => (
                  <tr key={device.device_id}>
                    <td>
                      <DeviceCell device={device} />
                    </td>
                    <td>{deviceTypeLabel(device.device_type)}</td>
                    {/* Registered devices have no stored IP. */}
                    <td className="text-muted">—</td>
                    <td>
                      <span className="tag tag-accent">App installed</span>
                    </td>
                    <td>{relativeTime(device.last_heartbeat)}</td>
                    <td />
                  </tr>
                ))}

              {showUnregistered &&
                discovered.map(item => (
                  <tr key={item.discovered_id}>
                    <td>{item.device_name ?? 'Unnamed device'}</td>
                    <td>{item.device_type ?? 'Unknown'}</td>
                    <td>{item.ip_address}</td>
                    <td>
                      <span className="tag tag-neutral">Unregistered</span>
                    </td>
                    <td>{relativeTime(item.last_seen)}</td>
                    <td>
                      <Button
                        variant="ghost"
                        small
                        onClick={() => void ignore(item.discovered_id)}
                      >
                        Ignore
                      </Button>
                    </td>
                  </tr>
                ))}
            </tbody>
          )}
        </table>
      </div>

      {loaded && total === 0 && (
        <EmptyState
          title="Nothing scanned yet"
          body="Open the mobile app and press Scan this WiFi to see what else is on your network."
        />
      )}

      <p className="panel-note">
        Discovered devices are found by asking the network who is advertising a
        service and by probing each address in turn. That finds TVs, printers,
        speakers and routers — it does not find phones or laptops, which
        advertise nothing and answer nothing. This is what was discovered, not
        everything that is connected.
      </p>
    </section>
  );
}
