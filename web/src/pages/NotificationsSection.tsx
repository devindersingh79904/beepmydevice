/** Settings › Notifications: the caller's own preferences, enforced on the server. */

import type {ReactElement} from 'react';

import {ErrorBanner, Toggle} from '@/components/primitives';
import {SETTINGS_STRINGS as T} from '@/constants/strings';
import {useApiErrors} from '@/hooks/useApiErrors';
import {usePreferences} from '@/hooks/usePreferences';
import type {NotificationPreferences} from '@/types/models';

const ROWS: {key: keyof NotificationPreferences; name: string; note: string}[] = [
  {key: 'notifications_enabled', name: T.NOTIFICATIONS_NAME, note: T.NOTIFICATIONS_NOTE},
  {key: 'alert_on_silent', name: T.SILENT_NAME, note: T.SILENT_NOTE},
  {key: 'sound_enabled', name: T.SOUND_NAME, note: T.SOUND_NOTE},
  {key: 'vibration_enabled', name: T.VIBRATION_NAME, note: T.VIBRATION_NOTE},
];

export function NotificationsSection(): ReactElement {
  const {preferences, save} = usePreferences();
  const errors = useApiErrors();

  const toggle = (key: keyof NotificationPreferences, value: boolean): void => {
    errors.clear();
    save({[key]: value}).catch(errors.capture);
  };

  return (
    <section className="panel settings-section">
      <h2 className="panel-title">{T.NOTIFICATIONS_TITLE}</h2>
      <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
      {ROWS.map(row => (
        <div className="setting-row" key={row.key}>
          <span>
            <span className="setting-name">{row.name}</span>
            <span className="setting-note">{row.note}</span>
          </span>
          <Toggle
            checked={preferences?.[row.key] ?? false}
            onChange={value => toggle(row.key, value)}
            label={row.name}
            /* Disabled until loaded, rather than showing a guessed state. */
            disabled={preferences === null}
          />
        </div>
      ))}
      <p className="setting-note">{T.NOTIFICATIONS_FOOTNOTE}</p>
    </section>
  );
}
