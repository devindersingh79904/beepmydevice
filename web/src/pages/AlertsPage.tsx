/**
 * The full alert history. The overall status is the server's (SENT, RECEIVED
 * once any target acknowledged, FAILED); the details show each target's own
 * outcome from `deliveries` (FEAT-005), which is where a partial delivery shows.
 */

import {useMemo, useState} from 'react';
import type {ReactElement} from 'react';

import {Dialog} from '@/components/Dialog';
import {FilterSelect, optionsFrom} from '@/components/FilterSelect';
import type {FilterOption} from '@/components/FilterSelect';
import {Pager} from '@/components/Pager';
import {
  AlertStatusTag,
  Button,
  DeliveryStatusTag,
  DetailRow,
  EmptyState,
  ErrorBanner,
  SkeletonRows,
} from '@/components/primitives';
import {
  ALERT_KIND_LABEL,
  ALERT_STRINGS,
  ALERTS_PAGE_STRINGS as T,
  COMMON_STRINGS,
  DELIVERY_STATUS_LABEL,
  NOUNS,
} from '@/constants/strings';
import {useDevices} from '@/contexts/DeviceContext';
import {useAlertFilters} from '@/hooks/useAlertFilters';
import type {AlertFilterState} from '@/hooks/useAlertFilters';
import {useAlerts} from '@/hooks/useAlerts';
import type {AlertLog, Device} from '@/types/models';
import {targetDeliveries, targetKind, targetNames} from '@/utils/alerts';
import type {OutcomeFilter, RangeFilter} from '@/utils/alerts';
import {DEFAULT_PAGE_SIZE} from '@/utils/constants';
import {count, deviceLabel, timestamp} from '@/utils/format';

const COLUMNS = 6;

const RANGE_OPTIONS: FilterOption<RangeFilter>[] = [
  {value: 'all', label: T.RANGE_ALL},
  {value: '7', label: T.RANGE_7},
  {value: '30', label: T.RANGE_30},
];

/** The outcomes the filter offers; PENDING is transient and not worth filtering on. */
const OUTCOME_OPTIONS: FilterOption<OutcomeFilter>[] = [
  {value: 'all', label: ALERT_STRINGS.OUTCOME_ALL},
  ...optionsFrom(DELIVERY_STATUS_LABEL, ['SENT', 'RECEIVED', 'FAILED', 'SUPPRESSED'] as const),
];

export function AlertsPage(): ReactElement {
  const {devices} = useDevices();
  const {alerts, pagination, loading, loaded, errors, page, setPage} =
    useAlerts(DEFAULT_PAGE_SIZE);
  const filters = useAlertFilters(alerts);
  const [detail, setDetail] = useState<AlertLog | null>(null);

  return (
    <>
      <ErrorBanner errors={errors} />
      <AlertToolbar filters={filters} devices={devices} />

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">{T.HISTORY_TITLE}</h2>
          {pagination !== null && (
            <span className="row-sub">{T.inTotal(count(pagination.total_count, NOUNS.ALERT))}</span>
          )}
        </div>
        <AlertTable
          alerts={filters.visible}
          devices={devices}
          loading={loading && !loaded}
          onView={setDetail}
        />
        {loaded && filters.visible.length === 0 && <NoAlerts filters={filters} />}
        <div className="pager-foot">
          <Pager
            pagination={pagination}
            page={page}
            onPage={setPage}
            note={filters.filtersApplied ? T.FILTERS_THIS_PAGE : undefined}
          />
        </div>
      </section>

      {detail !== null && (
        <AlertDetail alert={detail} devices={devices} onClose={() => setDetail(null)} />
      )}
    </>
  );
}

function AlertToolbar({filters, devices}: {filters: AlertFilterState; devices: Device[]}): ReactElement {
  const deviceOptions = useMemo<FilterOption<string>[]>(
    () => [
      {value: 'all', label: T.DEVICE_ALL},
      ...devices.map(device => ({value: device.device_id, label: deviceLabel(device)})),
    ],
    [devices],
  );

  return (
    <div className="toolbar">
      <FilterSelect
        id="range-filter"
        label={T.RANGE_LABEL}
        value={filters.filters.range}
        options={RANGE_OPTIONS}
        onChange={value => filters.set('range', value)}
      />
      <FilterSelect
        id="device-filter"
        label={T.DEVICE_LABEL}
        value={filters.filters.deviceId}
        options={deviceOptions}
        onChange={value => filters.set('deviceId', value)}
      />
      <FilterSelect
        id="alert-status-filter"
        label={ALERT_STRINGS.OUTCOME_FILTER_LABEL}
        value={filters.filters.status}
        options={OUTCOME_OPTIONS}
        onChange={value => filters.set('status', value)}
      />
    </div>
  );
}

function AlertTable({
  alerts,
  devices,
  loading,
  onView,
}: {
  alerts: AlertLog[];
  devices: Device[];
  loading: boolean;
  onView: (alert: AlertLog) => void;
}): ReactElement {
  return (
    <div className="table-scroll">
      <table className="table">
        <thead>
          <tr>
            <th>{T.COLUMN_TIMESTAMP}</th>
            <th>{T.COLUMN_SENT_BY}</th>
            <th>{T.COLUMN_DEVICES}</th>
            <th>{T.COLUMN_TYPE}</th>
            <th>{T.COLUMN_STATUS}</th>
            <th>{T.COLUMN_ACTION}</th>
          </tr>
        </thead>
        {loading ? (
          <SkeletonRows columns={COLUMNS} />
        ) : (
          <tbody>
            {alerts.map(alert => (
              <tr key={alert.alert_id}>
                <td data-label={T.COLUMN_TIMESTAMP}>{timestamp(alert.created_at)}</td>
                <td data-label={T.COLUMN_SENT_BY}>{T.SENT_BY_YOU}</td>
                <td data-label={T.COLUMN_DEVICES}>{targetNames(alert, devices).join(', ')}</td>
                <td data-label={T.COLUMN_TYPE}>{ALERT_KIND_LABEL[targetKind(alert)]}</td>
                <td data-label={T.COLUMN_STATUS}>
                  <AlertStatusTag status={alert.status} />
                </td>
                <td data-label={T.COLUMN_ACTION}>
                  <Button small onClick={() => onView(alert)}>
                    {T.VIEW}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

function NoAlerts({filters}: {filters: AlertFilterState}): ReactElement {
  return (
    <EmptyState
      title={T.NO_ALERTS_TITLE}
      body={filters.filtersApplied ? T.NO_MATCH : T.NO_ALERTS_BODY}
      action={
        filters.filtersApplied ? (
          <Button onClick={filters.clear}>{COMMON_STRINGS.CLEAR_FILTERS}</Button>
        ) : undefined
      }
    />
  );
}

/** The canvas's alert details slide-out: every target with its own outcome. */
function AlertDetail({
  alert,
  devices,
  onClose,
}: {
  alert: AlertLog;
  devices: Device[];
  onClose: () => void;
}): ReactElement {
  return (
    <Dialog
      title={T.DETAIL_TITLE}
      onClose={onClose}
      placement="side"
      actions={
        <Button variant="primary" onClick={onClose}>
          {COMMON_STRINGS.CLOSE}
        </Button>
      }
    >
      <DetailRow label={T.ALERT_ID}>
        <code>{alert.alert_id}</code>
      </DetailRow>
      <DetailRow label={T.TIMESTAMP}>{timestamp(alert.created_at)}</DetailRow>
      <DetailRow label={T.STATUS}>
        <AlertStatusTag status={alert.status} />
      </DetailRow>

      <p className="card-kicker detail-kicker">{ALERT_STRINGS.SENT_TO}</p>
      <ul className="delivery-list" aria-label={ALERT_STRINGS.SENT_TO}>
        {targetDeliveries(alert, devices).map(target => (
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
              {target.errorCode !== null && <span className="banner-code"> ({target.errorCode})</span>}
            </span>
          </li>
        ))}
      </ul>

      <p className="setting-note detail-kicker">
        {(alert.deliveries ?? []).length === 0 ? ALERT_STRINGS.LEGACY_NOTE : ALERT_STRINGS.STATUS_NOTE}
      </p>
    </Dialog>
  );
}
