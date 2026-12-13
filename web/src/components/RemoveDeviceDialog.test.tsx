/**
 * The removal note says what the server will do (device_service.remove_device):
 * a guest needs a new invite to rejoin (D1); an invited member's device takes
 * the member and all of their devices with it.
 */

import {act, fireEvent, render, screen} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {RemoveDeviceDialog} from '@/components/RemoveDeviceDialog';
import {COMMON_STRINGS, REMOVE_DEVICE_STRINGS} from '@/constants/strings';
import {makeDevice} from '@/test/fixtures';

const remove = vi.hoisted(() => vi.fn<[string], Promise<void>>());
vi.mock('@/contexts/DeviceContext', () => ({useDevices: () => ({remove})}));

beforeEach(() => {
  remove.mockReset();
  remove.mockResolvedValue(undefined);
});

describe('RemoveDeviceDialog', () => {
  it('tells the admin a removed guest needs a new invite to rejoin', () => {
    render(<RemoveDeviceDialog device={makeDevice({is_guest: true})} onClose={vi.fn()} />);

    expect(screen.getByText(REMOVE_DEVICE_STRINGS.GUEST_NOTE)).toBeInTheDocument();
    expect(REMOVE_DEVICE_STRINGS.GUEST_NOTE).toMatch(/new invite/);
    expect(screen.queryByText(REMOVE_DEVICE_STRINGS.OWNER_NOTE)).toBeNull();
  });

  it('warns that an invited member and all their devices leave, and that the admin can re-register', () => {
    render(<RemoveDeviceDialog device={makeDevice({is_guest: false})} onClose={vi.fn()} />);

    expect(screen.getByText(REMOVE_DEVICE_STRINGS.OWNER_NOTE)).toBeInTheDocument();
    expect(REMOVE_DEVICE_STRINGS.OWNER_NOTE).toMatch(/all of their devices leave the network/);
    expect(REMOVE_DEVICE_STRINGS.OWNER_NOTE).toMatch(/new invite/);
    expect(REMOVE_DEVICE_STRINGS.OWNER_NOTE).toMatch(/If it is yours, you can register it again/);
    expect(screen.queryByText(REMOVE_DEVICE_STRINGS.GUEST_NOTE)).toBeNull();
  });

  it('removes the device and closes once the server agrees', async () => {
    const onClose = vi.fn();
    const onRemoved = vi.fn();
    render(
      <RemoveDeviceDialog
        device={makeDevice({device_id: 'device-9'})}
        onClose={onClose}
        onRemoved={onRemoved}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: COMMON_STRINGS.REMOVE}));
    });

    expect(remove).toHaveBeenCalledWith('device-9');
    expect(onClose).toHaveBeenCalled();
    expect(onRemoved).toHaveBeenCalled();
  });
});
