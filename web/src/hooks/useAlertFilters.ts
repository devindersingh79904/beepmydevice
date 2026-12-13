/** The Alerts page's filters (QUAL-017), over the current page only: the endpoint takes none. */

import {useMemo, useState} from 'react';

import type {AlertLog} from '@/types/models';
import {NO_ALERT_FILTERS, filterAlerts} from '@/utils/alerts';
import type {AlertFilters} from '@/utils/alerts';

export interface AlertFilterState {
  filters: AlertFilters;
  /** Changes one filter, keeping the others. */
  set: <K extends keyof AlertFilters>(key: K, value: AlertFilters[K]) => void;
  visible: AlertLog[];
  filtersApplied: boolean;
  clear: () => void;
}

export function useAlertFilters(alerts: AlertLog[]): AlertFilterState {
  const [filters, setFilters] = useState<AlertFilters>(NO_ALERT_FILTERS);

  const visible = useMemo(() => filterAlerts(alerts, filters), [alerts, filters]);

  const set = <K extends keyof AlertFilters>(key: K, value: AlertFilters[K]): void =>
    setFilters(current => ({...current, [key]: value}));

  const filtersApplied =
    filters.status !== 'all' || filters.range !== 'all' || filters.deviceId !== 'all';

  return {filters, set, visible, filtersApplied, clear: () => setFilters(NO_ALERT_FILTERS)};
}
