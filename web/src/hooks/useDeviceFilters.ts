/** The Devices page's search, status filter and sort (QUAL-017). Client-side: the endpoint takes none. */

import {useMemo, useState} from 'react';

import type {Device} from '@/types/models';
import {filterDevices} from '@/utils/devices';
import type {DeviceSortKey, StatusFilter} from '@/utils/devices';

export interface DeviceFilters {
  status: StatusFilter;
  setStatus: (status: StatusFilter) => void;
  sort: DeviceSortKey;
  setSort: (sort: DeviceSortKey) => void;
  query: string;
  setQuery: (query: string) => void;
  /** The devices to draw, filtered and sorted. */
  visible: Device[];
  /** True when a filter, not the sort, is narrowing the list. */
  filtersApplied: boolean;
  /** Clears the filters; the sort stays. */
  clear: () => void;
}

export function useDeviceFilters(devices: Device[]): DeviceFilters {
  const [status, setStatus] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<DeviceSortKey>('name');
  const [query, setQuery] = useState('');

  const visible = useMemo(
    () => filterDevices(devices, status, query, sort),
    [devices, status, query, sort],
  );

  const clear = (): void => {
    setStatus('all');
    setQuery('');
  };

  return {
    status,
    setStatus,
    sort,
    setSort,
    query,
    setQuery,
    visible,
    filtersApplied: status !== 'all' || query.trim() !== '',
    clear,
  };
}
