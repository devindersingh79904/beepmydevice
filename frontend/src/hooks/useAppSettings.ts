/** Opens this app's page in the system settings, for screens (layering). */

import {useCallback} from 'react';

import * as deviceService from '@services/device';

export function useAppSettings(): {openAppSettings: () => Promise<void>} {
  const openAppSettings = useCallback(
    (): Promise<void> => deviceService.openAppSettings(),
    [],
  );
  return {openAppSettings};
}
