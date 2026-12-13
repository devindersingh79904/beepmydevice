/**
 * Which devices the send-alert dialog will target.
 *
 * A hand-picked selection over `MAX_ALERT_TARGETS` cannot be sent. The whole
 * network goes out as no ids, which has no limit, and only on an explicit
 * choice: opening the dialog for the whole network (no initial selection), or
 * "Select all" on a network larger than the limit. On a smaller network
 * "Select all" still names every device. An empty selection is nothing, not
 * everything, so it can never turn into a whole-network alert by accident. A
 * ticked device that stops being alertable while the dialog is open drops out.
 */

import {useMemo, useState} from 'react';

import type {Device} from '@/types/models';
import {exceedsTargetLimit} from '@/utils/alerts';

export interface AlertSelection {
  /** The ids to send; empty only for the whole network. */
  targets: string[];
  /** Every device, sent as the whole network. */
  wholeNetwork: boolean;
  allSelected: boolean;
  isOverLimit: boolean;
  nothingSelected: boolean;
  isTicked: (deviceId: string) => boolean;
  toggle: (deviceId: string) => void;
  toggleAll: () => void;
}

export function useAlertSelection(reachable: Device[], initialSelection: string[]): AlertSelection {
  const [selected, setSelected] = useState<Set<string>>(new Set(initialSelection));
  const [wholeNetwork, setWholeNetwork] = useState(initialSelection.length === 0);

  // Only devices still alertable: one that turned UNKNOWN while the dialog was
  // open drops out, or the server would refuse the whole request for it.
  const targets = useMemo(() => {
    if (wholeNetwork) {
      return [];
    }
    const reachableIds = new Set(reachable.map(device => device.device_id));
    return [...selected].filter(deviceId => reachableIds.has(deviceId));
  }, [wholeNetwork, selected, reachable]);

  const everyId = (): string[] => reachable.map(device => device.device_id);
  const choose = (whole: boolean, ids: Iterable<string>): void => {
    setWholeNetwork(whole);
    setSelected(new Set(ids));
  };

  const toggle = (deviceId: string): void => {
    // Unticking one device from "all" turns it into a hand-picked selection.
    const next = new Set(wholeNetwork ? everyId() : targets);
    if (!next.delete(deviceId)) {
      next.add(deviceId);
    }
    // Re-ticking the last device past the limit is "Select all" again: the
    // whole network, which has no limit, not an unsendable hand-picked list.
    const isEveryDevice = next.size === reachable.length && exceedsTargetLimit([...next]);
    choose(isEveryDevice, isEveryDevice ? [] : next);
  };

  const allSelected = wholeNetwork || (reachable.length > 0 && targets.length === reachable.length);

  const toggleAll = (): void => {
    if (allSelected) {
      choose(false, []);
      return;
    }
    const tooMany = exceedsTargetLimit(everyId());
    choose(tooMany, tooMany ? [] : everyId());
  };

  return {
    targets,
    wholeNetwork,
    allSelected,
    isOverLimit: exceedsTargetLimit(targets),
    nothingSelected: !wholeNetwork && targets.length === 0,
    isTicked: deviceId => wholeNetwork || selected.has(deviceId),
    toggle,
    toggleAll,
  };
}
