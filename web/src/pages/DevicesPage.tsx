/** Device management. Filtering and sorting are client-side; the endpoint takes neither. */

import {useMemo, useState} from 'react';
import type {ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {SendAlertDialog} from '@/components/SendAlertDialog';
import {
  Battery,
  Button,
  DeviceCell,
  EmptyState,
  ErrorBanner,
  SkeletonRows,
  StatusTag,
} from '@/components/primitives';
import {useDevices} from '@/contexts/DeviceContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {usePreferences} from '@/hooks/usePreferences';
import {isAlertable} from '@/services/device.service';
import type {Device} from '@/types/models';
import {deviceLabel, deviceTypeLabel, relativeTime} from '@/utils/format';

type StatusFilter = 'all' | 'online' | 'offline';
type SortKey = 'name' | 'status' | 'battery';

const COLUMNS = 6;

/** Online first, then off-network, then asleep. */
const STATUS_RANK: Record<Device['status'], number> = {ONLINE: 0, UNKNOWN: 1, OFFLINE: 2};

export function DevicesPage(): ReactElement {
  const {devices, loading, loaded, errors, remove} = useDevices();
  const {preferences, setPreferences} = usePreferences();
  const removeErrors = useApiErrors();

  const [status, setStatus] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<SortKey>('name');
  const [query, setQuery] = useState('');
  const [alertTargets, setAlertTargets] = useState<string[] | null>(null);
  const [confirming, setConfirming] = useState<Device | null>(null);
  const [removing, setRemoving] = useState(false);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();

    const filtered = devices.filter(device => {
      if (status === 'online' && device.status !== 'ONLINE') {
        return false;
      }
      // The "Offline" filter means "not online", so it includes UNKNOWN.
      if (status === 'offline' && device.status === 'ONLINE') {
        return false;
      }
      if (needle === '') {
        return true;
      }
      return deviceLabel(device).toLowerCase().includes(needle);
    });

    return [...filtered].sort((a, b) => {
      if (sort === 'status') {
        return STATUS_RANK[a.status] - STATUS_RANK[b.status];
      }
      if (sort === 'battery') {
        // Unknown battery sorts last, not as 0%.
        return (b.battery_level ?? -1) - (a.battery_level ?? -1);
      }
      return deviceLabel(a).localeCompare(deviceLabel(b));
    });
  }, [devices, status, sort, query]);

  const filtersApplied = status !== 'all' || query.trim() !== '';

  /**
   * Closes the confirmation, and its errors with it: they must not greet the
   * next one. A no-op while a removal is in flight, as Cancel is disabled then:
   * Escape or the backdrop must not close it before its outcome can be shown.
   */
  const closeConfirm = (): void => {
    if (removing) {
      return;
    }
    removeErrors.clear();
    setConfirming(null);
  };

  const confirmRemove = async (): Promise<void> => {
    if (confirming === null) {
      return;
    }
    setRemoving(true);
    removeErrors.clear();
    try {
      await remove(confirming.device_id);
      setConfirming(null);
    } catch (error) {
      removeErrors.capture(error);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <>
      <ErrorBanner errors={errors} />

      <div className="toolbar">
        <label className="sr-only" htmlFor="device-search">
          Search devices
        </label>
        <input
          id="device-search"
          className="input"
          type="search"
          placeholder="Search devices"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />

        <label className="sr-only" htmlFor="status-filter">
          Filter by status
        </label>
        <select
          id="status-filter"
          className="select"
          value={status}
          onChange={event => setStatus(event.target.value as StatusFilter)}
        >
          <option value="all">All status</option>
          <option value="online">Online</option>
          <option value="offline">Offline</option>
        </select>

        <label className="sr-only" htmlFor="sort-by">
          Sort by
        </label>
        <select
          id="sort-by"
          className="select"
          value={sort}
          onChange={event => setSort(event.target.value as SortKey)}
        >
          <option value="name">Sort by name</option>
          <option value="status">Sort by status</option>
          <option value="battery">Sort by battery</option>
        </select>

        <span className="toolbar-spacer" />

        <Button
          variant="primary"
          icon="bell"
          disabled={!devices.some(isAlertable)}
          onClick={() => setAlertTargets([])}
        >
          Send alert
        </Button>
      </div>

      <section className="panel">
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Device name</th>
                <th>Type</th>
                <th>Status</th>
                <th>Battery</th>
                <th>Last heartbeat</th>
                <th>Actions</th>
              </tr>
            </thead>

            {loading && !loaded ? (
              <SkeletonRows columns={COLUMNS} />
            ) : (
              <tbody>
                {visible.map(device => (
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
                      <div style={{display: 'flex', gap: 'var(--space-2)'}}>
                        <Button
                          variant="primary"
                          small
                          disabled={!isAlertable(device)}
                          onClick={() => setAlertTargets([device.device_id])}
                        >
                          Send alert
                        </Button>
                        <Button
                          variant="danger"
                          small
                          icon="trash"
                          onClick={() => setConfirming(device)}
                          aria-label={`Remove ${deviceLabel(device)}`}
                        >
                          Remove
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>

        {loaded && visible.length === 0 && (
          <EmptyState
            title="No devices found"
            body={
              filtersApplied
                ? 'No device matches these filters.'
                : 'Register your first device using the mobile app.'
            }
            action={
              filtersApplied ? (
                <Button
                  onClick={() => {
                    setStatus('all');
                    setQuery('');
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        )}
      </section>

      {alertTargets !== null && (
        <SendAlertDialog
          devices={devices}
          initialSelection={alertTargets}
          preferences={preferences}
          onPreferencesChange={setPreferences}
          onClose={() => setAlertTargets(null)}
        />
      )}

      {confirming !== null && (
        <Dialog
          title="Remove device"
          onClose={closeConfirm}
          actions={
            <>
              <Button onClick={closeConfirm} disabled={removing}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => void confirmRemove()} disabled={removing}>
                {removing ? 'Removing…' : 'Remove'}
              </Button>
            </>
          }
        >
          {/* A removal's errors are drawn here only, beside the action that failed. */}
          <ErrorBanner errors={removeErrors.banner} onDismiss={removeErrors.dismissBanner} />
          <p>
            <strong>{deviceLabel(confirming)}</strong> will stop appearing here and can no longer
            be alerted.
          </p>
          <p style={{marginTop: 'var(--space-2)'}}>
            {confirming.is_guest
              ? 'This is a guest device. It can rejoin by opening the app on this network again.'
              : 'The owner can register it again from the mobile app.'}
          </p>
        </Dialog>
      )}
    </>
  );
}
