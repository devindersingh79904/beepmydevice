/** The axios instance is mocked; no test performs a real network call. */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AxiosAdapter,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios';
import {AxiosError} from 'axios';
import {PermissionsAndroid, Platform} from 'react-native';
import DeviceInfo from 'react-native-device-info';
import {NetworkInfo} from 'react-native-network-info';

import type {ApiError, ApiResponse} from '../src/types/api';
import type {AuthToken} from '../src/types/user';
import {
  apiClient,
  SUPERSEDED_ERROR,
  createApiClient,
  setUnauthorizedHandler,
} from '../src/utils/api-client';
import {
  API_ROUTES,
  AUTHORIZATION_HEADER,
  CORRELATION_ID_HEADER,
  STORAGE_KEYS,
  WS_MAX_RECONNECT_ATTEMPTS,
  WS_RECONNECT_BASE_DELAY_MS,
  WS_RECONNECT_MAX_DELAY_MS,
  WS_SUPERSEDED,
} from '../src/utils/constants';
import {
  getBatteryLevel,
  getLocationPermission,
  getWifiMacAddress,
  requestLocationPermission,
} from '../src/services/device';
import * as websocketService from '../src/services/websocket';
import * as credentials from '../src/utils/credentials';
import {API_STRINGS} from '../src/constants/strings';

jest.mock('../src/services/api', () => ({
  post: jest.fn(),
  get: jest.fn(),
  put: jest.fn(),
  remove: jest.fn(),
  getPaginated: jest.fn(),
  isApiErrorArray: jest.requireActual('../src/services/api').isApiErrorArray,
}));

function envelope<T>(content: T): ApiResponse<T> {
  return {
    success: true,
    status_code: 200,
    data: {content},
    errors: [],
    correlation_id: 'test-correlation-id',
    timestamp: new Date().toISOString(),
  };
}

/** Lets queued promise callbacks run, even under fake timers. */
function flushPromises(): Promise<void> {
  return new Promise(resolve =>
    jest.requireActual('timers').setImmediate(resolve),
  );
}

function issuedTokens(
  access: string,
  refresh = `${access}-refresh`,
): AuthToken {
  return {
    user_id: 'user-1',
    token: access,
    token_type: 'Bearer',
    expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    refresh_token: refresh,
    refresh_expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    terms_version: null,
  };
}

/** A signed-in session whose access token expires `expiresInMs` from now. */
async function storeSession(
  access: string,
  expiresInMs: number,
): Promise<void> {
  await credentials.saveSessionTokens({
    token: access,
    expires_at: new Date(Date.now() + expiresInMs).toISOString(),
    refresh_token: 'refresh-1',
    refresh_expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  });
  await AsyncStorage.setItem(
    STORAGE_KEYS.USER,
    JSON.stringify({user_id: 'user-1'}),
  );
}

/** A session whose access token is good for an hour. */
async function signIn(access: string): Promise<void> {
  await storeSession(access, 3_600_000);
}

async function stored(key: string): Promise<unknown> {
  const raw = await AsyncStorage.getItem(key);
  return raw === null ? null : JSON.parse(raw);
}

function failWith(
  config: InternalAxiosRequestConfig,
  status: number,
  errors: ApiError[],
): never {
  throw new AxiosError('failed', 'ERR_BAD_REQUEST', config, null, {
    data: {
      success: false,
      status_code: status,
      data: null,
      errors,
      correlation_id: 'test-correlation-id',
      timestamp: new Date().toISOString(),
    },
    status,
    statusText: '',
    headers: {},
    config,
  } as AxiosResponse);
}

function ok(
  config: InternalAxiosRequestConfig,
  content: unknown,
): AxiosResponse {
  return {
    data: envelope(content),
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  } as AxiosResponse;
}

const EXPIRED: ApiError = {code: 'AUTH_002', message: 'expired'};
const INVALID: ApiError = {code: 'AUTH_003', message: 'invalid'};

/** Records the outgoing config and replies with `body`. */
function respondWith<T>(body: ApiResponse<T>): {
  adapter: AxiosAdapter;
  seen: {headers: Record<string, string>}[];
} {
  const seen: {headers: Record<string, string>}[] = [];
  const adapter: AxiosAdapter = async config => {
    seen.push({headers: config.headers as unknown as Record<string, string>});
    return {
      data: body,
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    } as AxiosResponse;
  };
  return {adapter, seen};
}

describe('api client', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  it('attaches the Bearer token to every request', async () => {
    await signIn('jwt-123');
    const client = createApiClient();
    const {adapter, seen} = respondWith(envelope({ok: true}));
    client.defaults.adapter = adapter;

    await client.get('/devices/list');

    expect(seen[0].headers[AUTHORIZATION_HEADER]).toBe('Bearer jwt-123');
  });

  it('attaches the session correlation ID to every request', async () => {
    const client = createApiClient();
    const {adapter, seen} = respondWith(envelope({ok: true}));
    client.defaults.adapter = adapter;

    await client.get('/devices/list');

    expect(seen[0].headers[CORRELATION_ID_HEADER]).toBeTruthy();
  });

  it('reuses one correlation ID for the whole session', async () => {
    const client = createApiClient();
    const {adapter, seen} = respondWith(envelope({ok: true}));
    client.defaults.adapter = adapter;

    await client.get('/devices/list');
    await client.get('/alerts/logs');

    expect(seen[0].headers[CORRELATION_ID_HEADER]).toBe(
      seen[1].headers[CORRELATION_ID_HEADER],
    );
  });

  it('unwraps data.content so callers never see the envelope', async () => {
    const client = createApiClient();
    const {adapter} = respondWith(envelope({device_id: 'abc'}));
    client.defaults.adapter = adapter;

    const response = await client.get('/devices/abc');

    expect(response.data).toEqual({content: {device_id: 'abc'}});
  });

  it('rejects a 200 that is not the envelope, such as a captive portal page', async () => {
    const client = createApiClient();
    client.defaults.adapter = async config =>
      ({
        data: '<html>Sign in to the hotel WiFi</html>',
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }) as AxiosResponse;

    await expect(client.get('/devices/list')).rejects.toEqual([
      expect.objectContaining({message: API_STRINGS.UNEXPECTED_RESPONSE}),
    ]);
  });

  it('throws the errors array on a failed response', async () => {
    const client = createApiClient();
    const failure: ApiResponse<null> = {
      success: false,
      status_code: 400,
      data: null,
      errors: [{code: 'ALERT_002', message: 'No devices available to alert'}],
      correlation_id: 'test-correlation-id',
      timestamp: new Date().toISOString(),
    };
    client.defaults.adapter = async config => {
      throw new AxiosError('Bad Request', 'ERR_BAD_REQUEST', config, null, {
        data: failure,
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        config,
      } as AxiosResponse);
    };

    await expect(client.post('/alerts/send', {})).rejects.toEqual([
      {code: 'ALERT_002', message: 'No devices available to alert'},
    ]);
  });

  it('keeps the session when the server denies permission', async () => {
    // AUTH_004 is a 403 from a valid token.
    await signIn('jwt-123');
    const client = createApiClient();
    const failure: ApiResponse<null> = {
      success: false,
      status_code: 403,
      data: null,
      errors: [
        {
          code: 'AUTH_004',
          message: 'You are not authorized to perform this action',
        },
      ],
      correlation_id: 'test-correlation-id',
      timestamp: new Date().toISOString(),
    };
    client.defaults.adapter = async config => {
      throw new AxiosError('Forbidden', 'ERR_BAD_REQUEST', config, null, {
        data: failure,
        status: 403,
        statusText: 'Forbidden',
        headers: {},
        config,
      } as AxiosResponse);
    };

    await expect(client.get('/devices/list')).rejects.toBeTruthy();

    await expect(credentials.getAccessToken()).resolves.toContain('jwt-123');
  });

  it('clears the stored token when the session has genuinely ended', async () => {
    await signIn('jwt-123');
    const client = createApiClient();
    const failure: ApiResponse<null> = {
      success: false,
      status_code: 401,
      data: null,
      errors: [{code: 'AUTH_002', message: 'Your session has expired'}],
      correlation_id: 'test-correlation-id',
      timestamp: new Date().toISOString(),
    };
    client.defaults.adapter = async config => {
      throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
        data: failure,
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config,
      } as AxiosResponse);
    };

    await expect(client.get('/devices/list')).rejects.toBeTruthy();

    expect(await credentials.getAccessToken()).toBeNull();
  });

  it('keeps DEVICE_ID through a session teardown (FE-001)', async () => {
    await signIn('jwt-123');
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('device-1'),
    );
    const client = createApiClient();
    client.defaults.adapter = async config => {
      throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
        data: {
          success: false,
          status_code: 401,
          data: null,
          errors: [{code: 'AUTH_003', message: 'Invalid token'}],
          correlation_id: 'test-correlation-id',
          timestamp: new Date().toISOString(),
        },
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config,
      } as AxiosResponse);
    };

    await expect(client.get('/devices/list')).rejects.toBeTruthy();

    expect(await credentials.getAccessToken()).toBeNull();
    expect(await AsyncStorage.getItem(STORAGE_KEYS.DEVICE_ID)).toContain(
      'device-1',
    );
  });

  it('sends a guest device token only when no session holds one (FE-002)', async () => {
    await credentials.saveDeviceToken('device-jwt');
    const client = createApiClient();
    const {adapter, seen} = respondWith(envelope({ok: true}));
    client.defaults.adapter = adapter;

    await client.put('/devices/device-1/heartbeat', {});
    await signIn('user-jwt');
    await client.get('/devices/list');

    expect(seen[0].headers[AUTHORIZATION_HEADER]).toBe('Bearer device-jwt');
    expect(seen[1].headers[AUTHORIZATION_HEADER]).toBe('Bearer user-jwt');
  });
});

describe('api client session refresh (FEAT-003, D4)', () => {
  let ended: jest.Mock;
  let refreshBodies: unknown[];
  let bearers: string[];

  beforeEach(async () => {
    await AsyncStorage.clear();
    ended = jest.fn();
    setUnauthorizedHandler(ended);
    refreshBodies = [];
    bearers = [];
  });

  afterEach(() => setUnauthorizedHandler(null));

  /** A server whose /auth/refresh answers `onRefresh` and whose other routes accept only `valid`. */
  function server(
    valid: string,
    onRefresh: (config: InternalAxiosRequestConfig) => AxiosResponse,
  ): AxiosAdapter {
    return async config => {
      if (config.url === API_ROUTES.REFRESH) {
        refreshBodies.push(JSON.parse(String(config.data)));
        return onRefresh(config);
      }
      const bearer = String(config.headers[AUTHORIZATION_HEADER] ?? '');
      bearers.push(bearer);
      return bearer === `Bearer ${valid}`
        ? ok(config, {ok: true})
        : failWith(config, 401, [EXPIRED]);
    };
  }

  it('renews the access token shortly before it expires', async () => {
    await storeSession('old-access', 30_000);
    const client = createApiClient();
    client.defaults.adapter = server('new-access', config =>
      ok(config, issuedTokens('new-access', 'refresh-2')),
    );

    await client.get('/devices/list');

    expect(refreshBodies).toEqual([{refresh_token: 'refresh-1'}]);
    expect(bearers).toEqual(['Bearer new-access']);
    expect(await credentials.getRefreshToken()).toBe('refresh-2');
  });

  it('refreshes once on AUTH_002 and replays the request', async () => {
    await storeSession('old-access', 3_600_000);
    const client = createApiClient();
    client.defaults.adapter = server('new-access', config =>
      ok(config, issuedTokens('new-access')),
    );

    const response = await client.get('/devices/list');

    expect(response.data).toEqual({content: {ok: true}});
    expect(bearers).toEqual(['Bearer old-access', 'Bearer new-access']);
    expect(refreshBodies).toHaveLength(1);
    expect(ended).not.toHaveBeenCalled();
  });

  it('shares one refresh between concurrent requests', async () => {
    await storeSession('old-access', 3_600_000);
    const client = createApiClient();
    client.defaults.adapter = server('new-access', config =>
      ok(config, issuedTokens('new-access')),
    );

    await Promise.all([client.get('/a'), client.get('/b'), client.get('/c')]);

    expect(refreshBodies).toHaveLength(1);
  });

  it('ends the session when the refresh is refused', async () => {
    await storeSession('old-access', 3_600_000);
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('device-1'),
    );
    const client = createApiClient();
    client.defaults.adapter = server('never', config =>
      failWith(config, 401, [INVALID]),
    );

    await expect(client.get('/devices/list')).rejects.toEqual([EXPIRED]);

    expect(ended).toHaveBeenCalledTimes(1);
    expect(await credentials.getAccessToken()).toBeNull();
    expect(await credentials.getRefreshToken()).toBeNull();
    expect(await stored(STORAGE_KEYS.USER)).toBeNull();
    expect(await stored(STORAGE_KEYS.DEVICE_ID)).toBe('device-1');
  });

  it('does not retry the same request twice', async () => {
    await storeSession('old-access', 3_600_000);
    const client = createApiClient();
    // The refresh succeeds, yet the server still says expired.
    client.defaults.adapter = server('never', config =>
      ok(config, issuedTokens('new-access')),
    );

    await expect(client.get('/devices/list')).rejects.toEqual([EXPIRED]);

    expect(bearers).toHaveLength(2);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('keeps the session when the refresh cannot reach the server', async () => {
    await storeSession('old-access', 3_600_000);
    const client = createApiClient();
    client.defaults.adapter = server('never', config => {
      throw new AxiosError('Network Error', 'ERR_NETWORK', config);
    });

    // Said as unreachable: the AUTH_002 is hidden from the user.
    await expect(client.get('/devices/list')).rejects.toEqual([
      {code: 'SYS_001', message: API_STRINGS.UNREACHABLE},
    ]);

    expect(ended).not.toHaveBeenCalled();
    expect(await credentials.getRefreshToken()).toBe('refresh-1');
  });

  /** Signs in as someone else while the refresh is in flight, then answers it. */
  function signInDuringRefresh(
    answer: (config: InternalAxiosRequestConfig) => AxiosResponse,
  ): AxiosAdapter {
    return async config => {
      if (config.url === API_ROUTES.REFRESH) {
        refreshBodies.push(JSON.parse(String(config.data)));
        await credentials.clearSessionTokens();
        await credentials.saveSessionTokens(
          issuedTokens('other-access', 'other-refresh'),
        );
        return answer(config);
      }
      bearers.push(String(config.headers[AUTHORIZATION_HEADER] ?? ''));
      return failWith(config, 401, [EXPIRED]);
    };
  }

  it('does not write a refresh back over a session signed in meanwhile', async () => {
    await storeSession('old-access', 3_600_000);
    const client = createApiClient();
    client.defaults.adapter = signInDuringRefresh(config =>
      ok(config, issuedTokens('new-access', 'refresh-2')),
    );

    // Neutral, not the AUTH_002 the new user would read as "session expired".
    await expect(client.get('/devices/list')).rejects.toEqual([
      SUPERSEDED_ERROR,
    ]);

    expect(refreshBodies).toEqual([{refresh_token: 'refresh-1'}]);
    // Not replayed under the new session, which is left as it was.
    expect(bearers).toEqual(['Bearer old-access']);
    expect(ended).not.toHaveBeenCalled();
    expect(await credentials.getAccessToken()).toBe('other-access');
    expect(await credentials.getRefreshToken()).toBe('other-refresh');
  });

  it('does not end a session signed in while the old refresh was refused', async () => {
    await storeSession('old-access', 3_600_000);
    const client = createApiClient();
    client.defaults.adapter = signInDuringRefresh(config =>
      failWith(config, 401, [INVALID]),
    );

    await expect(client.get('/devices/list')).rejects.toEqual([
      SUPERSEDED_ERROR,
    ]);

    expect(ended).not.toHaveBeenCalled();
    expect(await credentials.getAccessToken()).toBe('other-access');
  });

  it('gives a session signed in meanwhile its own refresh, not the old one', async () => {
    await storeSession('old-access', 3_600_000);
    let releaseOld: () => void = () => undefined;
    const oldHeld = new Promise<void>(resolve => {
      releaseOld = resolve;
    });
    let oldStarted: () => void = () => undefined;
    const oldInFlight = new Promise<void>(resolve => {
      oldStarted = resolve;
    });
    const client = createApiClient();
    client.defaults.adapter = async config => {
      if (config.url === API_ROUTES.REFRESH) {
        const body = JSON.parse(String(config.data)) as {refresh_token: string};
        refreshBodies.push(body);
        if (body.refresh_token === 'refresh-1') {
          oldStarted();
          await oldHeld;
          return ok(config, issuedTokens('old-renewed', 'refresh-2'));
        }
        return ok(config, issuedTokens('new-renewed', 'new-refresh-2'));
      }
      const bearer = String(config.headers[AUTHORIZATION_HEADER] ?? '');
      bearers.push(bearer);
      return bearer === 'Bearer new-renewed'
        ? ok(config, {ok: true})
        : failWith(config, 401, [EXPIRED]);
    };

    const oldRequest = client.get('/old');
    await oldInFlight;
    // A new sign-in whose access token is about to expire.
    await credentials.clearSessionTokens();
    await credentials.saveSessionTokens({
      ...issuedTokens('new-access', 'new-refresh'),
      expires_at: new Date(Date.now() + 30_000).toISOString(),
    });

    // Completes while the old refresh is still held: it did not join it.
    const response = await client.get('/new');
    releaseOld();

    expect(response.data).toEqual({content: {ok: true}});
    await expect(oldRequest).rejects.toEqual([SUPERSEDED_ERROR]);
    expect(refreshBodies).toEqual([
      {refresh_token: 'refresh-1'},
      {refresh_token: 'new-refresh'},
    ]);
    expect(ended).not.toHaveBeenCalled();
    expect(await credentials.getRefreshToken()).toBe('new-refresh-2');
  });

  it('does not revive a session signed out during its refresh', async () => {
    await storeSession('old-access', 30_000);
    const client = createApiClient();
    client.defaults.adapter = async config => {
      if (config.url === API_ROUTES.REFRESH) {
        await credentials.clearSessionTokens();
        return ok(config, issuedTokens('new-access', 'refresh-2'));
      }
      bearers.push(String(config.headers[AUTHORIZATION_HEADER] ?? ''));
      return ok(config, {ok: true});
    };

    await client.get('/health');

    expect(bearers).toEqual(['']);
    expect(ended).not.toHaveBeenCalled();
    expect(await credentials.getAccessToken()).toBeNull();
    expect(await credentials.getRefreshToken()).toBeNull();
  });

  it('ends the session on AUTH_003 without trying to refresh', async () => {
    await storeSession('old-access', 3_600_000);
    const client = createApiClient();
    client.defaults.adapter = async config => failWith(config, 401, [INVALID]);

    await expect(client.get('/devices/list')).rejects.toEqual([INVALID]);

    expect(refreshBodies).toHaveLength(0);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['AUTH_001, a wrong password', {code: 'AUTH_001', message: 'Wrong'}],
    ['AUTH_004, a denied permission', {code: 'AUTH_004', message: 'No'}],
    [
      'AUTH_003 on a field, a stale reset link',
      {code: 'AUTH_003', message: 'Bad link', field: 'token'},
    ],
  ])('keeps the session on %s', async (_label, error) => {
    await storeSession('old-access', 3_600_000);
    const client = createApiClient();
    client.defaults.adapter = async config => failWith(config, 401, [error]);

    await expect(client.get('/x')).rejects.toEqual([error]);

    expect(ended).not.toHaveBeenCalled();
    expect(await credentials.getAccessToken()).toBe('old-access');
  });
});

describe('device service', () => {
  it('returns null from getWifiMacAddress without location, and never asks', async () => {
    Platform.OS = 'android';
    jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
    const request = jest.spyOn(PermissionsAndroid, 'request');
    const requestMultiple = jest.spyOn(PermissionsAndroid, 'requestMultiple');

    await expect(getWifiMacAddress()).resolves.toBeNull();
    // A heartbeat must never raise the system dialog (PLAY-016).
    expect(request).not.toHaveBeenCalled();
    expect(requestMultiple).not.toHaveBeenCalled();
  });

  it('reports approximate location, which reads no BSSID', async () => {
    Platform.OS = 'android';
    jest
      .spyOn(PermissionsAndroid, 'check')
      .mockImplementation(
        async permission =>
          permission === PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
      );

    await expect(getLocationPermission()).resolves.toBe('approximate');
  });

  it('asks for fine and coarse together and recognises a permanent refusal', async () => {
    Platform.OS = 'android';
    const {ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION} =
      PermissionsAndroid.PERMISSIONS;
    const requestMultiple = jest
      .spyOn(PermissionsAndroid, 'requestMultiple')
      .mockResolvedValue({
        [ACCESS_FINE_LOCATION]: PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN,
        [ACCESS_COARSE_LOCATION]: PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN,
      } as never);

    await expect(requestLocationPermission()).resolves.toBe('blocked');
    expect(requestMultiple).toHaveBeenCalledWith([
      ACCESS_FINE_LOCATION,
      ACCESS_COARSE_LOCATION,
    ]);
  });

  it('reports precise location once fine is granted', async () => {
    Platform.OS = 'android';
    const {ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION} =
      PermissionsAndroid.PERMISSIONS;
    jest.spyOn(PermissionsAndroid, 'requestMultiple').mockResolvedValue({
      [ACCESS_FINE_LOCATION]: PermissionsAndroid.RESULTS.GRANTED,
      [ACCESS_COARSE_LOCATION]: PermissionsAndroid.RESULTS.GRANTED,
    } as never);

    await expect(requestLocationPermission()).resolves.toBe('granted');
  });

  it('returns null from getBatteryLevel on platforms without a battery', async () => {
    jest.spyOn(DeviceInfo, 'getBatteryLevel').mockResolvedValue(-1);

    await expect(getBatteryLevel()).resolves.toBeNull();
  });

  it('normalises the BSSID so it matches what the backend stored', async () => {
    Platform.OS = 'ios';
    jest.spyOn(NetworkInfo, 'getBSSID').mockResolvedValue('00-1a-2b-3c-4d-5e');

    await expect(getWifiMacAddress()).resolves.toBe('00:1A:2B:3C:4D:5E');
  });
});

describe('alert service', () => {
  // services/api is mocked for this block only.
  const apiModule = require('../src/services/api') as {
    post: jest.Mock;
    getPaginated: jest.Mock;
  };
  const alertModule =
    require('../src/services/alert') as typeof import('../src/services/alert');

  beforeEach(() => {
    apiModule.post.mockReset();
    apiModule.getPaginated.mockReset();
  });

  it('sends an empty device_ids array to target the whole network', async () => {
    apiModule.post.mockResolvedValue({alert_id: 'a1', delivery_status: []});

    await alertModule.sendAlert({device_ids: []});

    expect(apiModule.post).toHaveBeenCalledWith('/alerts/send', {
      device_ids: [],
    });
  });

  it('surfaces per-device delivery status', async () => {
    const delivery = [
      {device_id: 'd1', device_name: 'One', status: 'SENT', error_code: null},
      {
        device_id: 'd2',
        device_name: 'Two',
        status: 'FAILED',
        error_code: 'ALERT_004',
      },
    ];
    apiModule.post.mockResolvedValue({
      alert_id: 'a1',
      delivery_status: delivery,
    });

    const result = await alertModule.sendAlert({device_ids: ['d1', 'd2']});

    expect(result.delivery_status).toEqual(delivery);
  });
});

describe('websocket service', () => {
  /** What a dropped connection reports (RFC 6455 1006). */
  const ABNORMAL_CLOSE = {code: 1006};

  class FakeSocket {
    static instances: FakeSocket[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: {data: string}) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: ((event: {code: number}) => void) | null = null;
    sent: string[] = [];

    constructor(public url: string) {
      FakeSocket.instances.push(this);
    }

    send(frame: string): void {
      this.sent.push(frame);
    }

    close(): void {
      this.onclose?.(ABNORMAL_CLOSE);
    }
  }

  beforeEach(() => {
    jest.useFakeTimers();
    FakeSocket.instances = [];
    (global as unknown as {WebSocket: unknown}).WebSocket = FakeSocket;
  });

  afterEach(() => {
    websocketService.disconnect();
    jest.useRealTimers();
  });

  it('sends the stored token as the first frame after connecting', async () => {
    await signIn('jwt-123');
    websocketService.connect();
    FakeSocket.instances[0].onopen?.();
    await flushPromises();

    expect(FakeSocket.instances[0].sent).toEqual(['jwt-123']);
  });

  it('renews an expiring token before sending it (FEAT-003)', async () => {
    await storeSession('old-access', -1_000);
    apiClient.defaults.adapter = async config =>
      ({
        data: envelope(issuedTokens('new-access')),
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }) as AxiosResponse;

    websocketService.connect();
    FakeSocket.instances[0].onopen?.();
    await flushPromises();

    expect(FakeSocket.instances[0].sent).toEqual(['new-access']);
  });

  it('gives up when signed out instead of reconnecting forever', async () => {
    await AsyncStorage.clear();
    websocketService.connect();
    FakeSocket.instances[0].onopen?.();
    await flushPromises();

    expect(FakeSocket.instances[0].sent).toEqual([]);
    jest.runOnlyPendingTimers();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('reports whether it is open to a listener that arrives late', () => {
    expect(websocketService.isConnected()).toBe(false);
    websocketService.connect();
    FakeSocket.instances[0].onopen?.();

    expect(websocketService.isConnected()).toBe(true);
    websocketService.disconnect();
    expect(websocketService.isConnected()).toBe(false);
  });

  it('backs off exponentially between reconnect attempts', () => {
    websocketService.connect();

    FakeSocket.instances[0].onclose?.(ABNORMAL_CLOSE);
    jest.advanceTimersByTime(WS_RECONNECT_BASE_DELAY_MS);
    expect(FakeSocket.instances).toHaveLength(2);

    // The second wait is double the first.
    FakeSocket.instances[1].onclose?.(ABNORMAL_CLOSE);
    jest.advanceTimersByTime(WS_RECONNECT_BASE_DELAY_MS);
    expect(FakeSocket.instances).toHaveLength(2);

    jest.advanceTimersByTime(WS_RECONNECT_BASE_DELAY_MS);
    expect(FakeSocket.instances).toHaveLength(3);
  });

  it('stops retrying after WS_MAX_RECONNECT_ATTEMPTS', () => {
    websocketService.connect();

    for (
      let attempt = 0;
      attempt <= WS_MAX_RECONNECT_ATTEMPTS + 1;
      attempt += 1
    ) {
      FakeSocket.instances[FakeSocket.instances.length - 1].onclose?.(
        ABNORMAL_CLOSE,
      );
      jest.runOnlyPendingTimers();
    }

    expect(FakeSocket.instances.length).toBeLessThanOrEqual(
      WS_MAX_RECONNECT_ATTEMPTS + 1,
    );
  });

  /** Closes every socket until the service stops scheduling another. */
  function exhaustRetries(): void {
    for (
      let attempt = 0;
      attempt <= WS_MAX_RECONNECT_ATTEMPTS + 1;
      attempt += 1
    ) {
      FakeSocket.instances[FakeSocket.instances.length - 1].onclose?.(
        ABNORMAL_CLOSE,
      );
      jest.runOnlyPendingTimers();
    }
  }

  it('opens again on reconnectNow after giving up (PLAY-038)', () => {
    websocketService.connect();
    exhaustRetries();
    const givenUp = FakeSocket.instances.length;
    jest.runOnlyPendingTimers();
    expect(FakeSocket.instances).toHaveLength(givenUp);

    websocketService.reconnectNow();

    expect(FakeSocket.instances).toHaveLength(givenUp + 1);
    // And the backoff starts again from the first delay.
    FakeSocket.instances[givenUp].onclose?.(ABNORMAL_CLOSE);
    jest.advanceTimersByTime(WS_RECONNECT_BASE_DELAY_MS);
    expect(FakeSocket.instances).toHaveLength(givenUp + 2);
  });

  it('opens nothing on reconnectNow while a socket is open or signed out', () => {
    websocketService.reconnectNow();
    expect(FakeSocket.instances).toHaveLength(0);

    websocketService.connect();
    FakeSocket.instances[0].onopen?.();
    websocketService.reconnectNow();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('does not reconnect on its own when superseded (BE-030)', () => {
    websocketService.connect();
    FakeSocket.instances[0].onopen?.();

    FakeSocket.instances[0].onclose?.({code: WS_SUPERSEDED});
    jest.advanceTimersByTime(WS_RECONNECT_MAX_DELAY_MS);

    expect(FakeSocket.instances).toHaveLength(1);
    expect(websocketService.isConnected()).toBe(false);
  });

  it('opens once on reconnectNow after being superseded', () => {
    websocketService.connect();
    FakeSocket.instances[0].onclose?.({code: WS_SUPERSEDED});

    websocketService.reconnectNow();

    expect(FakeSocket.instances).toHaveLength(2);
    jest.advanceTimersByTime(WS_RECONNECT_MAX_DELAY_MS);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('still reconnects after an ordinary close code', () => {
    websocketService.connect();
    FakeSocket.instances[0].onclose?.(ABNORMAL_CLOSE);
    jest.advanceTimersByTime(WS_RECONNECT_BASE_DELAY_MS);

    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('cuts a pending backoff short on reconnectNow', () => {
    websocketService.connect();
    FakeSocket.instances[0].onclose?.(ABNORMAL_CLOSE);

    websocketService.reconnectNow();
    expect(FakeSocket.instances).toHaveLength(2);

    // The cancelled timer does not open a third.
    jest.runOnlyPendingTimers();
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('passes on checked frames and drops malformed ones (PLAY-027)', () => {
    const updates: unknown[] = [];
    const unsubscribe = websocketService.onStatusUpdate(update =>
      updates.push(update),
    );
    websocketService.connect();
    const socket = FakeSocket.instances[0];

    socket.onmessage?.({data: 'not json'});
    socket.onmessage?.({data: JSON.stringify({type: 'device_status'})});
    socket.onmessage?.({data: JSON.stringify(['device_status'])});
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'device_status',
        device_id: 'd1',
        status: 'ONLINE',
        battery: 'full',
      }),
    });
    unsubscribe();

    expect(updates).toEqual([
      {
        type: 'device_status',
        device_id: 'd1',
        status: 'ONLINE',
        battery: null,
        timestamp: null,
      },
    ]);
  });
});
