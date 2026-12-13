/**
 * FEAT-007 (Devices on your WiFi), FEAT-009 (the network record in Settings)
 * and the shared useAsyncAction (QUAL-019).
 */

import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  TextInput,
} from 'react-native';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';

import {DISCOVERED_STRINGS, NETWORK_STRINGS} from '../src/constants/strings';
import {ErrorProvider} from '../src/context/ErrorContext';
import {useAsyncAction} from '../src/hooks/useAsyncAction';
import {useNetworkRecord} from '../src/hooks/useNetworkRecord';
import {DiscoveredScreen} from '../src/screens/AppStack/DiscoveredScreen';
import {
  NetworkSection,
  isValidNetworkName,
} from '../src/screens/AppStack/settings/NetworkSection';
import type {DiscoveredDevice} from '../src/types/device';
import type {NetworkRecord} from '../src/types/network';
import {API_ROUTES, NETWORK_NAME_MAX_LENGTH} from '../src/utils/constants';

jest.mock('../src/services/api', () => {
  const actual = jest.requireActual('../src/services/api');
  return {
    ...actual,
    get: jest.fn(),
    patch: jest.fn(),
    remove: jest.fn(),
  };
});

const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: mockGoBack}),
}));

const api = require('../src/services/api') as {
  get: jest.Mock;
  patch: jest.Mock;
  remove: jest.Mock;
};
const networkService =
  require('../src/services/network') as typeof import('../src/services/network');
const deviceService =
  require('../src/services/device') as typeof import('../src/services/device');

const NETWORK: NetworkRecord = {
  wifi_id: 'wifi-1',
  name: 'Home',
  ssid: 'HomeWiFi',
  bssids: ['AA:BB:CC:DD:EE:01', 'AA:BB:CC:DD:EE:02'],
  is_admin: true,
  member_count: 3,
  created_at: '2026-12-01T12:00:00Z',
};

const TV: DiscoveredDevice = {
  discovered_id: 'disc-1',
  ip_address: '192.168.1.20',
  device_name: 'Living room TV',
  device_type: 'tv',
  discovered_via: 'MDNS',
  first_seen: '2026-12-13T10:00:00Z',
  last_seen: '2026-12-13T10:00:00Z',
};

const PRINTER: DiscoveredDevice = {
  ...TV,
  discovered_id: 'disc-2',
  ip_address: '192.168.1.30',
  device_name: null,
  device_type: null,
  discovered_via: 'SWEEP',
};

/**
 * react-native's exports are lazy getters: each component's module is
 * required, and on a cold cache transformed, the first time it is read. Read
 * here, at file load, that cost is not charged to the first test to render a
 * FlatList or a Modal. It was (about 0.6 s each on an idle machine), and under
 * load it pushed "lists what was found..." and "renames the network,
 * trimmed" past Jest's 5 s test timeout.
 */
void [
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  TextInput,
];

beforeEach(() => {
  jest.clearAllMocks();
});

describe('network and discovery services', () => {
  it('reads and renames the current network through API_ROUTES', async () => {
    api.get.mockResolvedValueOnce(NETWORK);
    api.patch.mockResolvedValueOnce({...NETWORK, name: 'Flat'});

    await expect(networkService.getCurrentNetwork()).resolves.toEqual(NETWORK);
    await expect(networkService.renameNetwork('Flat')).resolves.toEqual({
      ...NETWORK,
      name: 'Flat',
    });

    expect(api.get).toHaveBeenCalledWith(API_ROUTES.NETWORK_CURRENT);
    expect(api.patch).toHaveBeenCalledWith(API_ROUTES.NETWORK_CURRENT, {
      name: 'Flat',
    });
  });

  it('lists and ignores discovered devices through API_ROUTES', async () => {
    api.get.mockResolvedValueOnce([TV]);

    await expect(deviceService.listDiscovered()).resolves.toEqual([TV]);
    await deviceService.ignoreDiscovered('disc-1');

    expect(api.get).toHaveBeenCalledWith(API_ROUTES.DEVICE_DISCOVERED);
    expect(api.remove).toHaveBeenCalledWith(
      API_ROUTES.DEVICE_DISCOVERED_DETAIL('disc-1'),
    );
  });
});

describe('DiscoveredScreen (FEAT-007)', () => {
  function renderScreen(): void {
    render(
      <ErrorProvider>
        <DiscoveredScreen />
      </ErrorProvider>,
    );
  }

  it('lists what was found, says discovery is partial, and never offers an alert', async () => {
    api.get.mockResolvedValue([TV, PRINTER]);
    renderScreen();

    expect(await screen.findByText('Living room TV')).toBeTruthy();
    expect(screen.getByText(DISCOVERED_STRINGS.UNNAMED)).toBeTruthy();
    expect(
      screen.getByText(
        DISCOVERED_STRINGS.detail('192.168.1.20', DISCOVERED_STRINGS.VIA.MDNS),
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        DISCOVERED_STRINGS.detail('192.168.1.30', DISCOVERED_STRINGS.VIA.SWEEP),
      ),
    ).toBeTruthy();
    expect(screen.getByText(DISCOVERED_STRINGS.NOTE)).toBeTruthy();
    // A discovered device is not a Device: no Send alert over a printer.
    expect(screen.queryByText(/send alert/i)).toBeNull();
    expect(screen.getAllByText(DISCOVERED_STRINGS.IGNORE)).toHaveLength(2);
  });

  it('ignores one row', async () => {
    api.get.mockResolvedValue([TV, PRINTER]);
    api.remove.mockResolvedValue(undefined);
    renderScreen();

    fireEvent.press(
      await screen.findByLabelText(
        DISCOVERED_STRINGS.ignoreLabel('Living room TV'),
      ),
    );

    await waitFor(() =>
      expect(screen.queryByText('Living room TV')).toBeNull(),
    );
    expect(api.remove).toHaveBeenCalledWith(
      API_ROUTES.DEVICE_DISCOVERED_DETAIL('disc-1'),
    );
    expect(screen.getByText(DISCOVERED_STRINGS.UNNAMED)).toBeTruthy();
  });

  it('shows a refusal and reloads the list from the server', async () => {
    api.get.mockResolvedValue([TV]);
    api.remove.mockRejectedValue([
      {code: 'DEVICE_009', message: 'You do not administer this network'},
    ]);
    renderScreen();

    fireEvent.press(
      await screen.findByLabelText(
        DISCOVERED_STRINGS.ignoreLabel('Living room TV'),
      ),
    );

    expect(
      await screen.findByText('You do not administer this network'),
    ).toBeTruthy();
    expect(await screen.findByText('Living room TV')).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('says nothing was discovered yet when the list is empty', async () => {
    api.get.mockResolvedValue([]);
    renderScreen();

    expect(
      await screen.findByText(DISCOVERED_STRINGS.EMPTY_TITLE),
    ).toBeTruthy();
  });
});

type SectionProps = Omit<
  React.ComponentProps<typeof NetworkSection>,
  'record'
> & {reloadKey?: string};

/** The screen's part: one useNetworkRecord, handed to the section. */
function SectionHarness({
  reloadKey,
  ...props
}: SectionProps): React.JSX.Element {
  return <NetworkSection {...props} record={useNetworkRecord(reloadKey)} />;
}

describe('NetworkSection (FEAT-009)', () => {
  const runSafely = (action: () => Promise<unknown>): void => {
    action().catch(() => undefined);
  };

  function renderSection(props: Partial<SectionProps> = {}): {
    onRenamed: jest.Mock;
  } {
    const onRenamed = jest.fn();
    render(
      <ErrorProvider>
        <SectionHarness
          runSafely={runSafely}
          onRenamed={onRenamed}
          {...props}
        />
      </ErrorProvider>,
    );
    return {onRenamed};
  }

  it('shows the name, SSID, every BSSID, members and role', async () => {
    api.get.mockResolvedValue(NETWORK);
    renderSection();

    expect(await screen.findByText('Home')).toBeTruthy();
    expect(screen.getByText('HomeWiFi')).toBeTruthy();
    expect(screen.getByText(NETWORK_STRINGS.ROUTERS)).toBeTruthy();
    expect(
      screen.getByText('AA:BB:CC:DD:EE:01\nAA:BB:CC:DD:EE:02'),
    ).toBeTruthy();
    // member_count excludes the admin, and the row says so.
    expect(screen.getByText('3 invited members')).toBeTruthy();
    expect(screen.getByText(NETWORK_STRINGS.ROLE_ADMIN)).toBeTruthy();
    expect(screen.getByText(NETWORK_STRINGS.RENAME_ROW)).toBeTruthy();
  });

  it('offers no rename to a member', async () => {
    api.get.mockResolvedValue({
      ...NETWORK,
      name: null,
      bssids: ['AA:BB:CC:DD:EE:01'],
      is_admin: false,
    });
    renderSection();

    // Unnamed: the name row falls back to the SSID, as API.md asks.
    expect((await screen.findAllByText('HomeWiFi')).length).toBe(2);
    expect(screen.queryByText(NETWORK_STRINGS.UNNAMED)).toBeNull();
    expect(screen.getByText(NETWORK_STRINGS.ROUTER)).toBeTruthy();
    expect(screen.getByText(NETWORK_STRINGS.ROLE_MEMBER)).toBeTruthy();
    expect(screen.queryByText(NETWORK_STRINGS.RENAME_ROW)).toBeNull();
  });

  it('says "Not named" only when there is no SSID either', async () => {
    api.get.mockResolvedValue({...NETWORK, name: null, ssid: null});
    renderSection();

    expect(await screen.findByText(NETWORK_STRINGS.UNNAMED)).toBeTruthy();
    expect(screen.getByText(NETWORK_STRINGS.SSID_UNKNOWN)).toBeTruthy();
  });

  it.each([
    [0, 'No invited members'],
    [1, '1 invited member'],
    [2, '2 invited members'],
  ])('counts %i invited member(s), not the admin', async (count, label) => {
    api.get.mockResolvedValue({...NETWORK, member_count: count});
    renderSection();

    expect(await screen.findByText(label)).toBeTruthy();
  });

  it('loads the record again when the reload key changes', async () => {
    api.get.mockResolvedValue(NETWORK);
    const onRenamed = jest.fn();
    const section = (reloadKey: string): React.JSX.Element => (
      <ErrorProvider>
        <SectionHarness
          runSafely={runSafely}
          onRenamed={onRenamed}
          reloadKey={reloadKey}
        />
      </ErrorProvider>
    );
    const {rerender} = render(section('0'));
    expect(await screen.findByText('Home')).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(1);

    api.get.mockResolvedValue({...NETWORK, name: 'Cabin', is_admin: true});
    rerender(section('1'));

    expect(await screen.findByText('Cabin')).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(2);
    rerender(section('1'));
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('treats "no network yet" as a state, not an error', async () => {
    api.get.mockRejectedValue([
      {code: 'NETWORK_002', message: 'You are not on a network'},
    ]);
    renderSection();
    // Not claimed while the record is still loading.
    expect(screen.queryByText(NETWORK_STRINGS.NO_NETWORK)).toBeNull();

    expect(await screen.findByText(NETWORK_STRINGS.NO_NETWORK)).toBeTruthy();
    expect(screen.queryByText('You are not on a network')).toBeNull();
  });

  it('renames the network, trimmed', async () => {
    api.get.mockResolvedValue(NETWORK);
    api.patch.mockResolvedValue({...NETWORK, name: 'Flat'});
    const {onRenamed} = renderSection();

    fireEvent.press(await screen.findByText(NETWORK_STRINGS.RENAME_ROW));
    screen
      .getAllByLabelText(NETWORK_STRINGS.RENAME_LABEL)
      .forEach(input => fireEvent.changeText(input, '  Flat  '));
    await act(async () => {
      screen
        .getAllByText(NETWORK_STRINGS.RENAME_CONFIRM)
        .forEach(fireEvent.press);
    });

    expect(api.patch).toHaveBeenCalledWith(API_ROUTES.NETWORK_CURRENT, {
      name: 'Flat',
    });
    expect(onRenamed).toHaveBeenCalled();
    expect(await screen.findByText('Flat')).toBeTruthy();
  });

  it('refuses an empty name before asking the server', async () => {
    api.get.mockResolvedValue(NETWORK);
    renderSection();

    fireEvent.press(await screen.findByText(NETWORK_STRINGS.RENAME_ROW));
    screen
      .getAllByLabelText(NETWORK_STRINGS.RENAME_LABEL)
      .forEach(input => fireEvent.changeText(input, '   '));
    screen
      .getAllByText(NETWORK_STRINGS.RENAME_CONFIRM)
      .forEach(fireEvent.press);

    expect(
      screen.getAllByText(
        `✗ ${NETWORK_STRINGS.renameLength(NETWORK_NAME_MAX_LENGTH)}`,
      ).length,
    ).toBeGreaterThan(0);
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('shows a VAL_* refusal on the name field', async () => {
    api.get.mockResolvedValue(NETWORK);
    api.patch.mockRejectedValue([
      {code: 'VAL_001', message: 'Name is too long', field: 'name'},
    ]);
    const {onRenamed} = renderSection();

    fireEvent.press(await screen.findByText(NETWORK_STRINGS.RENAME_ROW));
    await act(async () => {
      screen
        .getAllByText(NETWORK_STRINGS.RENAME_CONFIRM)
        .forEach(fireEvent.press);
    });

    expect(
      (await screen.findAllByText('✗ Name is too long')).length,
    ).toBeGreaterThan(0);
    expect(onRenamed).not.toHaveBeenCalled();
  });

  it('links to Devices on your WiFi only when asked to', async () => {
    api.get.mockResolvedValue(NETWORK);
    const onOpenDiscovered = jest.fn();
    renderSection({onOpenDiscovered});

    fireEvent.press(await screen.findByText(DISCOVERED_STRINGS.SETTINGS_ROW));
    expect(onOpenDiscovered).toHaveBeenCalled();
  });

  it('validates the name length', () => {
    expect(isValidNetworkName('Home')).toBe(true);
    expect(isValidNetworkName(' ')).toBe(false);
    expect(isValidNetworkName('x'.repeat(NETWORK_NAME_MAX_LENGTH))).toBe(true);
    expect(isValidNetworkName('x'.repeat(NETWORK_NAME_MAX_LENGTH + 1))).toBe(
      false,
    );
  });
});

describe('useNetworkRecord reloads (FEAT-009)', () => {
  /** A promise the test settles by hand, to hold a request in flight. */
  function deferred<T>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
  } {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>(settle => (resolve = settle));
    return {promise, resolve};
  }

  const wrapper = ({
    children,
  }: {
    children: React.ReactNode;
  }): React.JSX.Element => <ErrorProvider>{children}</ErrorProvider>;

  it('keeps the previous record and admin while a reload runs', async () => {
    api.get.mockResolvedValueOnce(NETWORK);
    const {result, rerender} = renderHook(
      ({reloadKey}: {reloadKey: string}) => useNetworkRecord(reloadKey),
      {wrapper, initialProps: {reloadKey: '0'}},
    );
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isRefreshing).toBe(false);
    await waitFor(() => expect(result.current.isAdmin).toBe(true));

    const reload = deferred<NetworkRecord>();
    api.get.mockReturnValueOnce(reload.promise);
    rerender({reloadKey: '1'});

    // Mid-reload: the old record, its admin controls and no loading state.
    expect(result.current.isRefreshing).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isAdmin).toBe(true);
    expect(result.current.network?.name).toBe('Home');

    await act(async () => {
      reload.resolve({...NETWORK, name: 'Cabin', is_admin: false});
    });
    expect(result.current.isRefreshing).toBe(false);
    expect(result.current.network?.name).toBe('Cabin');
    expect(result.current.isAdmin).toBe(false);
  });

  it('drops an older response that lands after a newer one', async () => {
    const older = deferred<NetworkRecord>();
    const newer = deferred<NetworkRecord>();
    api.get
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    const {result, rerender} = renderHook(
      ({reloadKey}: {reloadKey: string}) => useNetworkRecord(reloadKey),
      {wrapper, initialProps: {reloadKey: '0'}},
    );
    rerender({reloadKey: '1'});
    expect(api.get).toHaveBeenCalledTimes(2);

    await act(async () => {
      newer.resolve({...NETWORK, name: 'Cabin'});
    });
    expect(result.current.network?.name).toBe('Cabin');
    expect(result.current.isLoading).toBe(false);

    await act(async () => {
      older.resolve({...NETWORK, name: 'Stale'});
    });
    expect(result.current.network?.name).toBe('Cabin');
    expect(result.current.isRefreshing).toBe(false);
  });

  it('drops an older failure that lands after a newer answer', async () => {
    let failOlder: (reason: unknown) => void = () => undefined;
    api.get
      .mockReturnValueOnce(new Promise((_, reject) => (failOlder = reject)))
      .mockResolvedValueOnce({...NETWORK, name: 'Cabin'});
    const {result, rerender} = renderHook(
      ({reloadKey}: {reloadKey: string}) => useNetworkRecord(reloadKey),
      {wrapper, initialProps: {reloadKey: '0'}},
    );
    rerender({reloadKey: '1'});
    await waitFor(() => expect(result.current.network?.name).toBe('Cabin'));

    await act(async () => {
      failOlder([{code: 'NETWORK_002', message: 'You are not on a network'}]);
    });
    expect(result.current.network?.name).toBe('Cabin');
  });

  it('lets a rename win over a load begun before it', async () => {
    api.get.mockResolvedValueOnce(NETWORK);
    const {result} = renderHook(() => useNetworkRecord(), {wrapper});
    await waitFor(() => expect(result.current.isAdmin).toBe(true));

    const reload = deferred<NetworkRecord>();
    api.get.mockReturnValueOnce(reload.promise);
    api.patch.mockResolvedValueOnce({...NETWORK, name: 'Flat'});
    let pendingReload: Promise<void> = Promise.resolve();
    act(() => {
      pendingReload = result.current.refresh();
    });
    expect(result.current.isRefreshing).toBe(true);

    await act(async () => {
      await expect(result.current.rename(' Flat ')).resolves.toBe(true);
    });
    expect(result.current.isRefreshing).toBe(false);
    await act(async () => {
      reload.resolve({...NETWORK, name: 'Stale'});
      await pendingReload;
    });
    expect(result.current.network?.name).toBe('Flat');
  });
});

describe('useAsyncAction (QUAL-019)', () => {
  it('is busy while a call runs and says whether it worked', async () => {
    const report = jest.fn();
    const {result} = renderHook(() => useAsyncAction(report));
    let finish: () => void = () => undefined;

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => {
      pending = result.current.run(
        () => new Promise<void>(resolve => (finish = resolve)),
      );
    });
    expect(result.current.isBusy).toBe(true);

    await act(async () => {
      finish();
      await expect(pending).resolves.toBe(true);
    });
    expect(result.current.isBusy).toBe(false);
    expect(report).not.toHaveBeenCalled();
  });

  it('reports a failure and resolves false', async () => {
    const report = jest.fn();
    const {result} = renderHook(() => useAsyncAction(report));
    const failure = [{code: 'SYS_001', message: 'Down'}];

    await act(async () => {
      await expect(
        result.current.run(() => Promise.reject(failure)),
      ).resolves.toBe(false);
    });
    expect(report).toHaveBeenCalledWith(failure);
    expect(result.current.isBusy).toBe(false);
  });

  it('rejects when the reporter rethrows', async () => {
    const bug = new Error('bug');
    const {result} = renderHook(() =>
      useAsyncAction(error => {
        throw error;
      }),
    );

    await act(async () => {
      await expect(result.current.run(() => Promise.reject(bug))).rejects.toBe(
        bug,
      );
    });
  });
});
