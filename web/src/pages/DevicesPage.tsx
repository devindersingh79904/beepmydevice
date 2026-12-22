/**
 * Device management: a toolbar, the table, and per row Send alert, Details
 * (FEAT-013) and, for the network's admin, Remove. Filtering and sorting are
 * client-side; the endpoint takes neither.
 */

import {useState} from 'react';
import type {ReactElement} from 'react';

import {DeviceDetailDrawer} from '@/components/DeviceDetailDrawer';
import {FilterSelect} from '@/components/FilterSelect';
import type {FilterOption} from '@/components/FilterSelect';
import {RemoveDeviceDialog} from '@/components/RemoveDeviceDialog';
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
import {COMMON_STRINGS, DEVICES_STRINGS as T} from '@/constants/strings';
import {useDevices} from '@/contexts/DeviceContext';
import {useNetwork} from '@/contexts/NetworkContext';
import {useDeviceFilters} from '@/hooks/useDeviceFilters';
import type {DeviceFilters} from '@/hooks/useDeviceFilters';
import type {Device} from '@/types/models';
import {isAlertable} from '@/utils/devices';
import type {DeviceSortKey, StatusFilter} from '@/utils/devices';
import {deviceLabel, deviceTypeLabel, relativeTime} from '@/utils/format';

const COLUMNS = 6;

const STATUS_OPTIONS: FilterOption<StatusFilter>[] = [
  {value: 'all', label: T.STATUS_ALL},
  {value: 'online', label: T.STATUS_ONLINE},
  {value: 'offline', label: T.STATUS_OFFLINE},
];

const SORT_OPTIONS: FilterOption<DeviceSortKey>[] = [
  {value: 'name', label: T.SORT_NAME},
  {value: 'status', label: T.SORT_STATUS},
  {value: 'battery', label: T.SORT_BATTERY},
];

/** What a row's buttons open: one dialog at a time. */
type Opened = {kind: 'alert'; targets: string[]} | {kind: 'remove'; device: Device} | {kind: 'details'; deviceId: string};

export function DevicesPage(): ReactElement {
  const {devices, loading, loaded, errors} = useDevices();
  const {network} = useNetwork();
  const filters = useDeviceFilters(devices);
  const [opened, setOpened] = useState<Opened | null>(null);
  const close = (): void => setOpened(null);

  return (
    <>
      <ErrorBanner errors={errors} />
      <DeviceToolbar
        filters={filters}
        canAlert={devices.some(isAlertable)}
        onAlertAll={() => setOpened({kind: 'alert', targets: []})}
      />

      <section className="panel">
        <div className="table-scroll">
          <table className="table">
            <DeviceTableHead />
            {loading && !loaded ? (
              <SkeletonRows columns={COLUMNS} />
            ) : (
              <tbody>
                {filters.visible.map(device => (
                  <DeviceRow
                    key={device.device_id}
                    device={device}
                    canRemove={network?.is_admin === true}
                    onOpen={setOpened}
                  />
                ))}
              </tbody>
            )}
          </table>
        </div>
        {loaded && filters.visible.length === 0 && <NoDevices filters={filters} />}
      </section>

      {opened?.kind === 'alert' && (
        <SendAlertDialog devices={devices} initialSelection={opened.targets} onClose={close} />
      )}
      {opened?.kind === 'remove' && <RemoveDeviceDialog device={opened.device} onClose={close} />}
      {opened?.kind === 'details' && <DeviceDetailDrawer deviceId={opened.deviceId} onClose={close} />}
    </>
  );
}

function DeviceToolbar({
  filters,
  canAlert,
  onAlertAll,
}: {
  filters: DeviceFilters;
  canAlert: boolean;
  onAlertAll: () => void;
}): ReactElement {
  return (
    <div className="toolbar">
      <label className="sr-only" htmlFor="device-search">
        {T.SEARCH_LABEL}
      </label>
      <input
        id="device-search"
        className="input"
        type="search"
        placeholder={T.SEARCH_PLACEHOLDER}
        value={filters.query}
        onChange={event => filters.setQuery(event.target.value)}
      />
      <FilterSelect
        id="status-filter"
        label={T.STATUS_FILTER_LABEL}
        value={filters.status}
        options={STATUS_OPTIONS}
        onChange={filters.setStatus}
      />
      <FilterSelect
        id="sort-by"
        label={T.SORT_LABEL}
        value={filters.sort}
        options={SORT_OPTIONS}
        onChange={filters.setSort}
      />
      <span className="toolbar-spacer" />
      <Button variant="primary" icon="bell" disabled={!canAlert} onClick={onAlertAll}>
        {COMMON_STRINGS.SEND_ALERT}
      </Button>
    </div>
  );
}

function DeviceTableHead(): ReactElement {
  return (
    <thead>
      <tr>
        <th>{T.COLUMN_NAME}</th>
        <th>{T.COLUMN_TYPE}</th>
        <th>{T.COLUMN_STATUS}</th>
        <th>{T.COLUMN_BATTERY}</th>
        <th>{T.COLUMN_HEARTBEAT}</th>
        <th>{T.COLUMN_ACTIONS}</th>
      </tr>
    </thead>
  );
}

function DeviceRow({
  device,
  canRemove,
  onOpen,
}: {
  device: Device;
  canRemove: boolean;
  onOpen: (opened: Opened) => void;
}): ReactElement {
  const label = deviceLabel(device);
  return (
    <tr>
      <td data-label={T.COLUMN_NAME}>
        <DeviceCell device={device} />
      </td>
      <td data-label={T.COLUMN_TYPE}>{deviceTypeLabel(device.device_type)}</td>
      <td data-label={T.COLUMN_STATUS}>
        <StatusTag status={device.status} />
      </td>
      <td data-label={T.COLUMN_BATTERY}>
        <Battery level={device.battery_level} />
      </td>
      <td data-label={T.COLUMN_HEARTBEAT}>{relativeTime(device.last_heartbeat)}</td>
      <td data-label={T.COLUMN_ACTIONS}>
        <div className="button-row">
          <Button
            variant="primary"
            small
            disabled={!isAlertable(device)}
            onClick={() => onOpen({kind: 'alert', targets: [device.device_id]})}
          >
            {COMMON_STRINGS.SEND_ALERT}
          </Button>
          <Button
            small
            onClick={() => onOpen({kind: 'details', deviceId: device.device_id})}
            aria-label={T.detailsLabel(label)}
          >
            {T.DETAILS}
          </Button>
          {canRemove && (
            <Button
              variant="danger"
              small
              icon="trash"
              onClick={() => onOpen({kind: 'remove', device})}
              aria-label={T.removeLabel(label)}
            >
              {COMMON_STRINGS.REMOVE}
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

function NoDevices({filters}: {filters: DeviceFilters}): ReactElement {
  return (
    <EmptyState
      title={T.EMPTY_TITLE}
      body={filters.filtersApplied ? T.EMPTY_FILTERED : T.EMPTY_BODY}
      action={
        filters.filtersApplied ? (
          <Button onClick={filters.clear}>{COMMON_STRINGS.CLEAR_FILTERS}</Button>
        ) : undefined
      }
    />
  );
}
