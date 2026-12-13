/** The delivery rate leaves targets with notifications off out, and says how many. */

import {render, screen} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';

import {ActivityPage} from '@/pages/ActivityPage';
import type {AlertLog} from '@/types/models';

const NOW = new Date().toISOString();

const ALL_OFF: AlertLog = {
  alert_id: 'alert-1',
  target_devices: ['a', 'b'],
  status: 'FAILED',
  created_at: NOW,
  deliveries: [
    {device_id: 'a', status: 'SUPPRESSED', error_code: 'ALERT_006', received_at: null},
    {device_id: 'b', status: 'SUPPRESSED', error_code: 'ALERT_006', received_at: null},
  ],
};
const REACHED: AlertLog = {
  alert_id: 'alert-2',
  target_devices: ['a'],
  status: 'RECEIVED',
  created_at: NOW,
  deliveries: [{device_id: 'a', status: 'RECEIVED', error_code: null, received_at: NOW}],
};

vi.mock('@/contexts/DeviceContext', () => ({useDevices: () => ({devices: []})}));
vi.mock('@/hooks/useAlerts', () => ({
  useAlerts: () => ({alerts: [ALL_OFF, REACHED], loading: false, loaded: true, errors: []}),
}));

describe('ActivityPage delivery rate', () => {
  it('is 100% when the only unreached targets had notifications off', () => {
    render(<ActivityPage />);

    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(
      screen.getByText('Across 1 push in the last 2 alerts; 2 with notifications off'),
    ).toBeInTheDocument();
  });
});
