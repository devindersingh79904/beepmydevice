/**
 * Alert receipts (FEAT-004): the app rings, then acknowledges the push with
 * the alert and device it names, through the one api-client, in every app
 * state, and with a guest's device token when there is no session.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type {AxiosResponse, InternalAxiosRequestConfig} from 'axios';
import {NativeModules} from 'react-native';
import {
  onMessage,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';
import type {RemoteMessage} from '@react-native-firebase/messaging';

import {
  acknowledgeAlert,
  handleAlertPush,
  receiptTargetOf,
} from '../src/services/alertReceipt';
import * as notificationService from '../src/services/notification';
import {apiClient} from '../src/utils/api-client';
import {API_ROUTES, AUTHORIZATION_HEADER} from '../src/utils/constants';
import {saveDeviceToken} from '../src/utils/credentials';

type Handler = (message: RemoteMessage) => Promise<void>;

const ALERT_ID = '0b9a7c1e-2f3d-4e5f-8a9b-0c1d2e3f4a5b';
const DEVICE_ID = '9f8e7d6c-5b4a-4321-8fed-cba987654321';

const show = NativeModules.AlertAlarm.show as jest.Mock;

/** What the backend sends: data-only, every value a string. */
function alertPush(data: Record<string, string> = {}): RemoteMessage {
  return {
    data: {
      type: 'alert',
      title: 'BeepMyDevice',
      body: 'Someone is looking for this device!',
      alert_id: ALERT_ID,
      device_id: DEVICE_ID,
      ...data,
    },
  } as unknown as RemoteMessage;
}

/** Every request the api-client sends, answered with a success envelope. */
let requests: InternalAxiosRequestConfig[] = [];

function answerWith(status = 200): void {
  apiClient.defaults.adapter = async config => {
    requests.push(config);
    const body = {
      success: status < 400,
      status_code: status,
      data: {
        content: {alert_id: ALERT_ID, device_id: DEVICE_ID, recorded: true},
      },
      errors:
        status < 400 ? [] : [{code: 'ALERT_008', message: 'Not delivered'}],
      correlation_id: 'test',
      timestamp: new Date().toISOString(),
    };
    if (status >= 400) {
      const error = Object.assign(new Error('refused'), {
        isAxiosError: true,
        response: {data: body, status, statusText: '', headers: {}, config},
        config,
      });
      throw error;
    }
    return {
      data: body,
      status,
      statusText: 'OK',
      headers: {},
      config,
    } as AxiosResponse;
  };
}

beforeEach(async () => {
  jest.clearAllMocks();
  requests = [];
  await AsyncStorage.clear();
  answerWith();
});

describe('receiptTargetOf', () => {
  it('reads the alert and device an alert push names', () => {
    expect(receiptTargetOf(alertPush().data)).toEqual({
      alertId: ALERT_ID,
      deviceId: DEVICE_ID,
    });
  });

  it('ignores a push that is not an alert', () => {
    expect(receiptTargetOf(alertPush({type: 'other'}).data)).toBeNull();
  });

  it('ignores an alert from an API that names no alert', () => {
    expect(receiptTargetOf({type: 'alert'})).toBeNull();
  });

  it('never puts anything but a UUID into the path', () => {
    expect(
      receiptTargetOf(alertPush({alert_id: '../../auth/account'}).data),
    ).toBeNull();
    expect(receiptTargetOf(alertPush({device_id: 'x'}).data)).toBeNull();
  });
});

describe('acknowledgeAlert', () => {
  it('posts the device to the alert receipt route', async () => {
    await expect(acknowledgeAlert(alertPush())).resolves.toBe(true);

    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('post');
    expect(requests[0].url).toBe(API_ROUTES.ALERT_RECEIVED(ALERT_ID));
    expect(JSON.parse(String(requests[0].data))).toEqual({
      device_id: DEVICE_ID,
    });
  });

  it("sends a guest's device token when there is no session", async () => {
    await saveDeviceToken('guest-device-token');

    await acknowledgeAlert(alertPush());

    expect(requests[0].headers[AUTHORIZATION_HEADER]).toBe(
      'Bearer guest-device-token',
    );
  });

  it('sends nothing for a push without IDs', async () => {
    await expect(
      acknowledgeAlert({data: {type: 'alert'}} as unknown as RemoteMessage),
    ).resolves.toBe(false);

    expect(requests).toHaveLength(0);
  });

  it('swallows a refusal, so the ring is never disturbed', async () => {
    answerWith(409);

    await expect(acknowledgeAlert(alertPush())).resolves.toBe(false);
  });
});

describe('handleAlertPush', () => {
  it('rings, then acknowledges', async () => {
    await handleAlertPush(alertPush());

    expect(show).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
  });

  it('is the foreground listener', async () => {
    notificationService.startListening();
    const handler = jest.mocked(onMessage).mock.calls[0][1] as Handler;

    await handler(alertPush());

    expect(show).toHaveBeenCalledTimes(1);
    expect(requests[0].url).toBe(API_ROUTES.ALERT_RECEIVED(ALERT_ID));
    notificationService.stopListening();
  });

  it('is the background and killed-state handler', async () => {
    notificationService.registerBackgroundHandler();
    const handler = jest.mocked(setBackgroundMessageHandler).mock
      .calls[0][1] as Handler;

    await handler(alertPush());

    expect(show).toHaveBeenCalledTimes(1);
    expect(requests[0].url).toBe(API_ROUTES.ALERT_RECEIVED(ALERT_ID));
  });
});
