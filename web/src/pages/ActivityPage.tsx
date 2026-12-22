/** Activity over the last week, computed from a bounded sample the screen states. */

import {useMemo} from 'react';
import type {ReactElement} from 'react';

import {ActivityChart} from '@/components/ActivityChart';
import {
  AlertStatusTag,
  EmptyState,
  ErrorBanner,
  SkeletonRows,
  Stat,
} from '@/components/primitives';
import {ACTIVITY_STRINGS as T, COMMON_STRINGS, NOUNS} from '@/constants/strings';
import {useDevices} from '@/contexts/DeviceContext';
import {useAlerts} from '@/hooks/useAlerts';
import type {AlertLog, Device} from '@/types/models';
import {bucketByDay, deliveryStats, mostAlerted, targetNames} from '@/utils/alerts';
import type {ActivityDay, DeliveryStats} from '@/utils/alerts';
import {ACTIVITY_SAMPLE_SIZE, ACTIVITY_WINDOW_DAYS, RECENT_ACTIVITY_ROWS} from '@/utils/constants';
import {count, timestamp} from '@/utils/format';

const COLUMNS = 3;
const SKELETON_ROWS = 5;

/** What the rate is over; suppressed targets are named apart, as they are not failures. */
function deliveryNote(alertCount: number, delivery: DeliveryStats): string {
  if (alertCount === 0) {
    return T.NO_ALERTS;
  }
  const base = T.across(count(delivery.measured, NOUNS.PUSH), count(alertCount, NOUNS.ALERT));
  return delivery.suppressed === 0 ? base : `${base}${T.suppressed(delivery.suppressed)}`;
}

export function ActivityPage(): ReactElement {
  const {devices} = useDevices();
  const {alerts, loading, loaded, errors} = useAlerts(ACTIVITY_SAMPLE_SIZE);
  const days = useMemo(() => bucketByDay(alerts, ACTIVITY_WINDOW_DAYS), [alerts]);

  return (
    <>
      <ErrorBanner errors={errors} />
      <ActivityStats alerts={alerts} devices={devices} days={days} />

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">{T.chartTitle(ACTIVITY_WINDOW_DAYS)}</h2>
        </div>
        <ActivityChart days={days} />
      </section>

      <RecentActivity alerts={alerts} devices={devices} loading={loading && !loaded} loaded={loaded} />
    </>
  );
}

function ActivityStats({
  alerts,
  devices,
  days,
}: {
  alerts: AlertLog[];
  devices: Device[];
  days: ActivityDay[];
}): ReactElement {
  const thisWeek = useMemo(() => days.reduce((total, day) => total + day.count, 0), [days]);
  const delivery = useMemo(() => deliveryStats(alerts), [alerts]);
  const top = useMemo(() => mostAlerted(alerts, devices), [alerts, devices]);

  return (
    <section className="stat-grid">
      <Stat
        label={T.WEEK_LABEL}
        value={String(thisWeek)}
        note={T.lastDays(ACTIVITY_WINDOW_DAYS)}
        icon="bell"
        muted={thisWeek === 0}
      />
      <Stat
        label={T.RATE_LABEL}
        value={delivery.rate === null ? COMMON_STRINGS.NO_VALUE : T.percent(delivery.rate)}
        note={deliveryNote(alerts.length, delivery)}
        icon="activity"
        muted={delivery.rate === null}
      />
      <Stat
        label={T.TOP_LABEL}
        value={top?.name ?? COMMON_STRINGS.NO_VALUE}
        note={top === null ? T.NO_ALERTS_YET : count(top.count, NOUNS.ALERT)}
        icon="smartphone"
        muted={top === null}
        small
      />
    </section>
  );
}

function RecentActivity({
  alerts,
  devices,
  loading,
  loaded,
}: {
  alerts: AlertLog[];
  devices: Device[];
  loading: boolean;
  loaded: boolean;
}): ReactElement {
  const recent = useMemo(() => alerts.slice(0, RECENT_ACTIVITY_ROWS), [alerts]);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">{T.RECENT_TITLE}</h2>
      </div>
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>{T.COLUMN_TIMESTAMP}</th>
              <th>{T.COLUMN_DEVICES}</th>
              <th>{T.COLUMN_STATUS}</th>
            </tr>
          </thead>
          {loading ? (
            <SkeletonRows columns={COLUMNS} rows={SKELETON_ROWS} />
          ) : (
            <tbody>
              {recent.map(alert => (
                <tr key={alert.alert_id}>
                  <td data-label={T.COLUMN_TIMESTAMP}>{timestamp(alert.created_at)}</td>
                  <td data-label={T.COLUMN_DEVICES}>{targetNames(alert, devices).join(', ')}</td>
                  <td data-label={T.COLUMN_STATUS}>
                    <AlertStatusTag status={alert.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </div>
      {loaded && recent.length === 0 && <EmptyState title={T.EMPTY_TITLE} body={T.EMPTY_BODY} />}
    </section>
  );
}
