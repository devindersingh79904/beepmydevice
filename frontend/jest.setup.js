/**
 * Jest environment setup.
 *
 * Every native module the app touches is mocked here rather than in individual
 * tests: they are all unavailable under Node, and a test that forgets one fails
 * with an unrelated "cannot read property of undefined" deep inside a library.
 */

/* eslint-env jest */

jest.mock('react-native-config', () => ({
  __esModule: true,
  default: {
    API_BASE_URL: 'http://localhost:8000',
    WS_BASE_URL: 'ws://localhost:8000',
  },
}));

jest.mock('@react-native-async-storage/async-storage', () => {
  // A real in-memory store, not jest.fn() stubs: the storage wrapper is worth
  // exercising for real, and round-tripping JSON is most of what it does.
  let store = {};
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async key => (key in store ? store[key] : null)),
      setItem: jest.fn(async (key, value) => {
        store[key] = value;
      }),
      removeItem: jest.fn(async key => {
        delete store[key];
      }),
      multiRemove: jest.fn(async keys => {
        keys.forEach(key => delete store[key]);
      }),
      clear: jest.fn(async () => {
        store = {};
      }),
    },
  };
});

jest.mock('react-native-keychain', () => {
  // The Keystore/Keychain as an in-memory map keyed by service, emptied before
  // every test (jest.after-env.js) so no test inherits another's session.
  const entries = new Map();
  return {
    __esModule: true,
    ACCESSIBLE: {
      AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly',
    },
    STORAGE_TYPE: {AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth'},
    setGenericPassword: jest.fn(async (username, password, options) => {
      entries.set(options.service, {username, password, options});
      return {service: options.service, storage: options.storage};
    }),
    getGenericPassword: jest.fn(async options => {
      const entry = entries.get(options.service);
      return entry === undefined
        ? false
        : {service: options.service, username: entry.username, password: entry.password};
    }),
    resetGenericPassword: jest.fn(async options => entries.delete(options.service)),
    __entries: entries,
  };
});

jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: {
    getDeviceName: jest.fn(async () => 'Test Device'),
    getModel: jest.fn(() => 'Pixel 8'),
    getSystemVersion: jest.fn(() => '17.0'),
    getBatteryLevel: jest.fn(async () => 0.85),
    // ANDROID_ID / identifierForVendor: the stable identity the backend
    // matches a re-registration on.
    getUniqueId: jest.fn(async () => 'test-install-id'),
    getBundleId: jest.fn(() => 'com.beepmydevice'),
  },
}));

jest.mock('react-native-network-info', () => ({
  NetworkInfo: {
    getBSSID: jest.fn(async () => '00:1a:2b:3c:4d:5e'),
    getSSID: jest.fn(async () => 'Home-WiFi'),
    // The address the subnet sweep derives its /24 from.
    getIPV4Address: jest.fn(async () => '192.168.1.42'),
  },
}));

// The mDNS module is native and absent under Node. The scanner requires it
// lazily and degrades to a sweep when it is missing, so the default here is a
// Zeroconf that finds nothing: a test that wants announcements provides its
// own listeners.
jest.mock('react-native-zeroconf', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    on: jest.fn(),
    scan: jest.fn(),
    stop: jest.fn(),
    removeDeviceListeners: jest.fn(),
  })),
}));

jest.mock('@react-native-firebase/messaging', () => ({
  // The modular API: every call takes the instance getMessaging() returns. A
  // test steers one with requestPermission.mockResolvedValueOnce(...) instead
  // of having to re-mock the module.
  __esModule: true,
  AuthorizationStatus: {AUTHORIZED: 1, PROVISIONAL: 2, DENIED: 0},
  getMessaging: jest.fn(() => ({})),
  requestPermission: jest.fn(async () => 1),
  hasPermission: jest.fn(async () => 1),
  getToken: jest.fn(async () => 'push-token'),
  getAPNSToken: jest.fn(async () => 'apns-token'),
  registerDeviceForRemoteMessages: jest.fn(async () => undefined),
  deleteToken: jest.fn(async () => undefined),
  onMessage: jest.fn(() => jest.fn()),
  onTokenRefresh: jest.fn(() => jest.fn()),
  setBackgroundMessageHandler: jest.fn(),
}));

// The app's own Android modules (android/.../NotificationStatusModule.kt and
// AlertAlarm.kt). Status reports everything enabled and nothing restricted; a
// test that wants a blocked state overrides getStatus with
// mockResolvedValueOnce(...).
require('react-native').NativeModules.NotificationStatus = {
  getStatus: jest.fn().mockResolvedValue({
    notificationsEnabled: true,
    alertChannelsEnabled: true,
    dndAccessGranted: false,
    unusedAppRestrictions: false,
  }),
  openUnusedAppSettings: jest.fn().mockResolvedValue(undefined),
};
require('react-native').NativeModules.AlertAlarm = {
  show: jest.fn().mockResolvedValue(true),
  stop: jest.fn().mockResolvedValue(undefined),
};

// The library's own mock: online, and addEventListener returns an unsubscribe.
// A test that goes offline calls the listener it was given.
jest.mock('@react-native-community/netinfo', () =>
  require('@react-native-community/netinfo/jest/netinfo-mock.js'),
);

jest.mock('react-native-vector-icons/Feather', () => 'Feather');
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'MCIcons');
