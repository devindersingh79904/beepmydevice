/** The top bar's connection note, including the paused state of a superseded socket (BE-030). */

import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {Layout} from '@/components/Layout';
import {LAYOUT_STRINGS} from '@/constants/strings';

const socket = vi.hoisted(() => ({live: false, superseded: false, reconnect: vi.fn()}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({session: {email: 'me@example.com'}, signOut: vi.fn()}),
}));
vi.mock('@/contexts/DeviceContext', () => ({useDevices: () => socket}));

function renderLayout(): void {
  render(
    <MemoryRouter>
      <Layout />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  socket.live = false;
  socket.superseded = false;
  socket.reconnect.mockReset();
});

describe('Layout connection note', () => {
  it('says live while the socket is open', () => {
    socket.live = true;
    renderLayout();

    expect(screen.getByText(LAYOUT_STRINGS.LIVE)).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: LAYOUT_STRINGS.RECONNECT})).toBeNull();
  });

  it('says reconnecting after an ordinary drop, with no button', () => {
    renderLayout();

    expect(screen.getByText(LAYOUT_STRINGS.RECONNECTING)).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: LAYOUT_STRINGS.RECONNECT})).toBeNull();
  });

  it('says paused when superseded, and reconnects once on request', () => {
    socket.superseded = true;
    renderLayout();

    expect(screen.getByText(LAYOUT_STRINGS.PAUSED)).toBeInTheDocument();
    expect(screen.queryByText(LAYOUT_STRINGS.RECONNECTING)).toBeNull();

    fireEvent.click(screen.getByRole('button', {name: LAYOUT_STRINGS.RECONNECT}));

    expect(socket.reconnect).toHaveBeenCalledTimes(1);
  });
});
