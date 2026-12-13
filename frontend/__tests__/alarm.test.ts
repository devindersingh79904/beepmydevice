/**
 * The ringing alert (REL-012, REL-013): one path for every app state, the
 * owner's preferences picking the channel sound, and a way to stop it.
 */

import {Linking, NativeModules} from 'react-native';
import {
  deleteToken,
  onMessage,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';
import type {RemoteMessage} from '@react-native-firebase/messaging';

import {ALERT_STRINGS} from '../src/constants/strings';
import {
  alertKeyOf,
  optionsOf,
  presentAlert,
  soundOf,
  stopAlarm,
} from '../src/services/alarm';
import * as notificationService from '../src/services/notification';
import {ALERT_RING_TIMEOUT_MS} from '../src/utils/constants';

type Handler = (message: RemoteMessage) => Promise<void>;

const show = NativeModules.AlertAlarm.show as jest.Mock;
const stop = NativeModules.AlertAlarm.stop as jest.Mock;

/** What the backend sends: data-only, every value a string. */
function alertPush(data: Record<string, string> = {}): RemoteMessage {
  return {
    data: {
      type: 'alert',
      title: 'BeepMyDevice',
      body: 'Someone is looking for this device!',
      sound: 'true',
      vibration: 'true',
      alert_on_silent: 'false',
      ...data,
    },
  } as unknown as RemoteMessage;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('channel choice from the preferences', () => {
  it('rings on the notification stream by default', () => {
    expect(soundOf(alertPush().data)).toBe('notification');
  });

  it('rings on the alarm stream when alert_on_silent is on', () => {
    expect(soundOf(alertPush({alert_on_silent: 'true'}).data)).toBe('alarm');
  });

  it('is silent when sound is off, even with alert_on_silent', () => {
    expect(
      soundOf(alertPush({sound: 'false', alert_on_silent: 'true'}).data),
    ).toBe('silent');
  });

  it('honours vibration off and rings until the named timeout', () => {
    expect(optionsOf(alertPush({vibration: 'false'}).data)).toEqual({
      title: 'BeepMyDevice',
      body: 'Someone is looking for this device!',
      stopLabel: ALERT_STRINGS.STOP,
      timeoutMs: ALERT_RING_TIMEOUT_MS,
      sound: 'notification',
      vibration: false,
    });
  });

  it('falls back to its own text and the defaults when fields are missing', () => {
    expect(optionsOf({type: 'alert'})).toMatchObject({
      title: ALERT_STRINGS.FALLBACK_TITLE,
      body: ALERT_STRINGS.FALLBACK_BODY,
      sound: 'notification',
      vibration: true,
    });
  });
});

describe('alertKeyOf', () => {
  it('prefers the alert id, then the FCM message id', () => {
    const withId = alertPush({alert_id: 'alert-1'});
    const withMessageId = {...alertPush(), messageId: 'msg-1'} as RemoteMessage;

    expect(alertKeyOf({...withId, messageId: 'msg-1'} as RemoteMessage)).toBe(
      'alert-1',
    );
    expect(alertKeyOf(withMessageId)).toBe('msg-1');
    expect(alertKeyOf(alertPush({alert_id: ''}))).toBeUndefined();
  });
});

describe('presentAlert', () => {
  it('posts the ringing notification for an alert', async () => {
    await presentAlert(alertPush({alert_on_silent: 'true'}));

    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({sound: 'alarm', stopLabel: ALERT_STRINGS.STOP}),
    );
  });

  it('claims the alert by its id, so the native fallback stands down (REL-027)', async () => {
    await presentAlert(alertPush({alert_id: 'alert-1'}));

    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({alertKey: 'alert-1'}),
    );
  });

  it('sends no key when the push has neither an alert id nor a message id', async () => {
    await presentAlert(alertPush());

    expect(show.mock.calls[0][0]).not.toHaveProperty('alertKey');
  });

  it('ignores any other message', async () => {
    await presentAlert({data: {type: 'other'}} as unknown as RemoteMessage);

    expect(show).not.toHaveBeenCalled();
  });

  it('never throws when the native side fails', async () => {
    show.mockRejectedValueOnce(new Error('boom'));

    await expect(presentAlert(alertPush())).resolves.toBeUndefined();
  });

  it('stops a ringing alert, and swallows a failure doing so', async () => {
    await stopAlarm();
    stop.mockRejectedValueOnce(new Error('gone'));
    await stopAlarm();

    expect(stop).toHaveBeenCalledTimes(2);
  });
});

describe('message handlers', () => {
  it('rings in the foreground through the same path', async () => {
    notificationService.startListening();
    const handler = jest.mocked(onMessage).mock.calls[0][1] as Handler;

    await handler(alertPush());

    expect(show).toHaveBeenCalledTimes(1);
    notificationService.stopListening();
  });

  it('rings in the background and killed state through the same path', async () => {
    notificationService.registerBackgroundHandler();
    const handler = jest.mocked(setBackgroundMessageHandler).mock
      .calls[0][1] as Handler;

    await handler(alertPush({sound: 'false'}));

    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({sound: 'silent'}),
    );
  });

  it('stopping the foreground listener leaves a ringing alert alone', () => {
    notificationService.startListening();
    notificationService.stopListening();

    expect(stop).not.toHaveBeenCalled();
  });
});

describe('push token and delivery checks', () => {
  it('deletes the push token, and survives Firebase failing', async () => {
    await notificationService.deletePushToken();
    jest.mocked(deleteToken).mockRejectedValueOnce(new Error('offline'));
    await notificationService.deletePushToken();

    expect(deleteToken).toHaveBeenCalledTimes(2);
  });

  it('reports app pausing and Do Not Disturb access', async () => {
    jest
      .mocked(NativeModules.NotificationStatus.getStatus)
      .mockResolvedValueOnce({
        notificationsEnabled: true,
        alertChannelsEnabled: true,
        dndAccessGranted: true,
        unusedAppRestrictions: true,
      });

    await expect(notificationService.getDeliveryChecks()).resolves.toEqual({
      mayBePausedWhenUnused: true,
      hasDndAccess: true,
    });
  });

  it('reports nothing when the checks cannot be read', async () => {
    jest
      .mocked(NativeModules.NotificationStatus.getStatus)
      .mockRejectedValueOnce(new Error('no'));

    await expect(notificationService.getDeliveryChecks()).resolves.toBeNull();
  });

  it('opens the unused-app settings, or the app settings if that fails', async () => {
    const openSettings = jest
      .spyOn(Linking, 'openSettings')
      .mockResolvedValue(undefined);
    const native = NativeModules.NotificationStatus
      .openUnusedAppSettings as jest.Mock;

    await notificationService.openUnusedAppSettings();
    native.mockRejectedValueOnce(new Error('no activity'));
    await notificationService.openUnusedAppSettings();

    expect(native).toHaveBeenCalledTimes(2);
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('opens the Do Not Disturb access settings', async () => {
    const sendIntent = jest
      .spyOn(Linking, 'sendIntent')
      .mockResolvedValue(undefined);

    await notificationService.openDndAccessSettings();

    expect(sendIntent).toHaveBeenCalledWith(
      'android.settings.NOTIFICATION_POLICY_ACCESS_SETTINGS',
    );
  });
});
