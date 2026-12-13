/**
 * The full alert history. The overall status is the server's (SENT, RECEIVED
 * once any target acknowledged, FAILED); the details show each target's own
 * outcome from `deliveries` (FEAT-005), which is where a partial delivery shows.
 */

import {useMemo, useState} from 'react';
import type {ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {
  AlertStatusTag,
  Button,
  DeliveryStatusTag,
  EmptyState,
  ErrorBanner,
  SkeletonRows,
} from '@/components/primitives';
import {useDevices} from '@/contexts/DeviceContext';
import {useAlerts} from '@/hooks/useAlerts';
import {ALERT_STRINGS} from '@/constants/strings';
import {
  matchesOutcome,
  targetDeliveries,
  targetKind,
  targetNames,
} from '@/services/alert.service';
import type {OutcomeFilter} from '@/services/alert.service';
import type {AlertLog} from '@/types/models';
import {DAY_MS, DEFAULT_PAGE_SIZE, DELIVERY_STATUS_LABEL} from '@/utils/constants';
import {count, timestamp} from '@/utils/format';

type RangeFilter = 'all' | '7' | '30';

const COLUMNS = 6;

/** The outcomes the filter offers; PENDING is transient and not worth filtering on. */
const OUTCOME_OPTIONS = ['SENT', 'RECEIVED', 'FAILED', 'SUPPRESSED'] as const;

export function AlertsPage(): ReactElement {
  const {devices} = useDevices();
  const {alerts, pagination, loading, loaded, errors, page, setPage} =
    useAlerts(DEFAULT_PAGE_SIZE);

  const [status, setStatus] = useState<OutcomeFilter>('all');
  const [range, setRange] = useState<RangeFilter>('all');
  const [deviceId, setDeviceId] = useState<string>('all');
  const [detail, setDetail] = useState<AlertLog | null>(null);

  // Client-side over the current page only; the endpoint takes no filters.
  const visible = useMemo(() => {
    const earliest = range === 'all' ? 0 : Date.now() - Number(range) * DAY_MS;

    return alerts.filter(alert => {
      if (!matchesOutcome(alert, status)) {
        return false;
      }
      if (deviceId !== 'all' && !alert.target_devices.includes(deviceId)) {
        return false;
      }
      return Date.parse(alert.created_at) >= earliest;
    });
  }, [alerts, status, range, deviceId]);

  const filtersApplied = status !== 'all' || range !== 'all' || deviceId !== 'all';

  return (
    <>
      <ErrorBanner errors={errors} />

      <div className="toolbar">
        <label className="sr-only" htmlFor="range-filter">
          Date range
        </label>
        <select
          id="range-filter"
          className="select"
          value={range}
          onChange={event => setRange(event.target.value as RangeFilter)}
        >
          <option value="all">All time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </select>

        <label className="sr-only" htmlFor="device-filter">
          Device
        </label>
        <select
          id="device-filter"
          className="select"
          value={deviceId}
          onChange={event => setDeviceId(event.target.value)}
        >
          <option value="all">All devices</option>
          {devices.map(device => (
            <option key={device.device_id} value={device.device_id}>
              {device.device_name ?? 'Unnamed device'}
            </option>
          ))}
        </select>

        <label className="sr-only" htmlFor="alert-status-filter">
          {ALERT_STRINGS.OUTCOME_FILTER_LABEL}
        </label>
        <select
          id="alert-status-filter"
          className="select"
          value={status}
          onChange={event => setStatus(event.target.value as OutcomeFilter)}
        >
          <option value="all">{ALERT_STRINGS.OUTCOME_ALL}</option>
          {OUTCOME_OPTIONS.map(outcome => (
            <option key={outcome} value={outcome}>
              {DELIVERY_STATUS_LABEL[outcome]}
            </option>
          ))}
        </select>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">Full alert history</h2>
          {pagination !== null && (
            <span className="row-sub">
              {count(pagination.total_count, 'alert')} in total
            </span>
          )}
        </div>

        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Sent by</th>
                <th>Devices</th>
                <th>Type</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>

            {loading && !loaded ? (
              <SkeletonRows columns={COLUMNS} />
            ) : (
              <tbody>
                {visible.map(alert => (
                  <tr key={alert.alert_id}>
                    <td>{timestamp(alert.created_at)}</td>
                    {/* This endpoint only returns the admin's own alerts. */}
                    <td>You</td>
                    <td>{targetNames(alert, devices).join(', ')}</td>
                    <td>{targetKind(alert)}</td>
                    <td>
                      <AlertStatusTag status={alert.status} />
                    </td>
                    <td>
                      <Button small onClick={() => setDetail(alert)}>
                        View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>

        {loaded && visible.length === 0 && (
          <EmptyState
            title="No alerts found"
            body={
              filtersApplied
                ? 'No alert on this page matches these filters.'
                : 'Alerts you send will be listed here, newest first.'
            }
            action={
              filtersApplied ? (
                <Button
                  onClick={() => {
                    setStatus('all');
                    setRange('all');
                    setDeviceId('all');
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        )}

        {pagination !== null && pagination.total_pages > 1 && (
          <div
            className="panel-head"
            style={{borderBottom: 0, borderTop: 'var(--rule-section) solid var(--color-divider)'}}
          >
            <span className="row-sub">
              Page {pagination.current_page} of {pagination.total_pages}
              {filtersApplied && ' — filters apply to this page only'}
            </span>
            <div style={{display: 'flex', gap: 'var(--space-2)'}}>
              <Button small disabled={!pagination.has_prev} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button small disabled={!pagination.has_next} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          </div>
        )}
      </section>

      {detail !== null && (
        <Dialog
          title="Alert details"
          onClose={() => setDetail(null)}
          actions={
            <Button variant="primary" onClick={() => setDetail(null)}>
              Close
            </Button>
          }
        >
          <div className="setting-row">
            <span className="setting-name">Alert ID</span>
            <code>{detail.alert_id}</code>
          </div>
          <div className="setting-row">
            <span className="setting-name">Timestamp</span>
            <span>{timestamp(detail.created_at)}</span>
          </div>
          <div className="setting-row">
            <span className="setting-name">Status</span>
            <AlertStatusTag status={detail.status} />
          </div>

          <p className="card-kicker" style={{marginTop: 'var(--space-3)'}}>
            {ALERT_STRINGS.SENT_TO}
          </p>
          <ul className="delivery-list" aria-label={ALERT_STRINGS.SENT_TO}>
            {targetDeliveries(detail, devices).map(target => (
              <li key={target.deviceId} className="setting-row">
                <span>
                  <span className="setting-name">{target.name}</span>
                  {target.receivedAt !== null && (
                    <span className="setting-note">
                      {ALERT_STRINGS.receivedAt(timestamp(target.receivedAt))}
                    </span>
                  )}
                </span>
                <span>
                  {target.status === null ? (
                    <span className="row-sub">{ALERT_STRINGS.LEGACY_DELIVERY}</span>
                  ) : (
                    <DeliveryStatusTag status={target.status} />
                  )}
                  {target.errorCode !== null && (
                    <span className="banner-code"> ({target.errorCode})</span>
                  )}
                </span>
              </li>
            ))}
          </ul>

          <p className="setting-note" style={{marginTop: 'var(--space-3)'}}>
            {(detail.deliveries ?? []).length === 0
              ? ALERT_STRINGS.LEGACY_NOTE
              : ALERT_STRINGS.STATUS_NOTE}
          </p>
        </Dialog>
      )}
    </>
  );
}
