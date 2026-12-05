/**
 * Settings. Profile editing, network renaming and account deletion have no
 * endpoint in Phase 1, so they are drawn disabled with the reason stated.
 */

import {useMemo, useState} from 'react';
import type {FormEvent, ReactElement} from 'react';


import {PolicyDates, PolicySections} from '@/components/PolicyDocument';
import {INVITE_STRINGS, MEMBER_STRINGS} from '@/constants/strings';
import {InvitesSection} from '@/pages/InvitesSection';
import {MembersSection} from '@/pages/MembersSection';
import {
  Button,
  ErrorBanner,
  Field,
  GuestTag,
  PasswordInput,
  StatusTag,
  Toggle,
} from '@/components/primitives';
import {useAuth} from '@/contexts/AuthContext';
import {useDevices} from '@/contexts/DeviceContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {usePreferences} from '@/hooks/usePreferences';
import * as authService from '@/services/auth.service';
import type {NotificationPreferences} from '@/types/models';
import {NOT_YET_AVAILABLE} from '@/utils/constants';
import {deviceLabel, relativeTime, shortDate} from '@/utils/format';

type Section =
  | 'profile'
  | 'password'
  | 'notifications'
  | 'guests'
  | 'invites'
  | 'members'
  | 'network'
  | 'about'
  | 'privacy';

const SECTIONS: {id: Section; label: string}[] = [
  {id: 'profile', label: 'Profile'},
  {id: 'password', label: 'Password'},
  {id: 'notifications', label: 'Notifications'},
  {id: 'guests', label: 'Manage guests'},
  {id: 'invites', label: INVITE_STRINGS.NAV_LABEL},
  {id: 'members', label: MEMBER_STRINGS.NAV_LABEL},
  {id: 'network', label: 'WiFi networks'},
  {id: 'about', label: 'About'},
  {id: 'privacy', label: 'Privacy'},
];

export function SettingsPage(): ReactElement {
  const [section, setSection] = useState<Section>('profile');

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label="Settings sections">
        {SECTIONS.map(entry => (
          <button
            key={entry.id}
            type="button"
            className={section === entry.id ? 'nav-item is-active' : 'nav-item'}
            aria-current={section === entry.id ? 'page' : undefined}
            onClick={() => setSection(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      <div className="settings-panels">
        {section === 'profile' && <ProfileSection />}
        {section === 'password' && <PasswordSection />}
        {section === 'notifications' && <NotificationsSection />}
        {section === 'guests' && <GuestsSection />}
        {section === 'invites' && <InvitesSection />}
        {section === 'members' && <MembersSection />}
        {section === 'network' && <NetworkSection />}
        {section === 'about' && <AboutSection onOpenPrivacy={() => setSection('privacy')} />}
        {section === 'privacy' && <PrivacySection />}
      </div>
    </div>
  );
}

/* --- profile ------------------------------------------------------------ */

function ProfileSection(): ReactElement {
  const {session} = useAuth();

  return (
    <section className="panel settings-section">
      <h2 className="panel-title">Profile</h2>

      <Field label="Email" htmlFor="profile-email">
        <input id="profile-email" className="input" value={session?.email ?? ''} disabled />
      </Field>

      <p className="setting-note">
        This is the address you signed in with, kept locally. The API returns no
        profile, so it cannot be confirmed or changed here.
      </p>

      <div className="hr" style={{margin: 'var(--space-3) 0'}} />

      <div className="setting-row">
        <span>
          <span className="setting-name">Display name</span>
          <span className="setting-note">{NOT_YET_AVAILABLE}</span>
        </span>
        <Button disabled>Edit</Button>
      </div>

      <div className="setting-row">
        <span>
          <span className="setting-name">Profile photo</span>
          <span className="setting-note">{NOT_YET_AVAILABLE}</span>
        </span>
        <Button disabled>Upload photo</Button>
      </div>

      {session !== null && (
        <p className="setting-note">Session expires {shortDate(session.expires_at)}.</p>
      )}
    </section>
  );
}

/* --- password ----------------------------------------------------------- */

function PasswordSection(): ReactElement {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const errors = useApiErrors();

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    setDone(false);
    setMismatch(false);

    if (next !== confirm) {
      setMismatch(true);
      return;
    }

    setBusy(true);
    try {
      await authService.changePassword(current, next);
      setDone(true);
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (error) {
      errors.capture(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="panel settings-section" onSubmit={event => void submit(event)}>
      <h2 className="panel-title">Change password</h2>

      <ErrorBanner errors={errors.banner} onDismiss={errors.clear} />
      {done && <p className="setting-note">Password updated.</p>}

      <Field
        label="Current password"
        htmlFor="current-password"
        error={errors.fields.current_password}
      >
        <PasswordInput
          id="current-password"
          autoComplete="current-password"
          required
          invalid={errors.fields.current_password !== undefined}
          value={current}
          onChange={setCurrent}
        />
      </Field>

      <Field label="New password" htmlFor="new-password" error={errors.fields.new_password}>
        <PasswordInput
          id="new-password"
          autoComplete="new-password"
          required
          invalid={errors.fields.new_password !== undefined}
          value={next}
          onChange={setNext}
        />
      </Field>

      <Field
        label="Confirm password"
        htmlFor="confirm-password"
        error={mismatch ? 'The two passwords do not match.' : undefined}
      >
        <PasswordInput
          id="confirm-password"
          autoComplete="new-password"
          required
          invalid={mismatch}
          value={confirm}
          onChange={setConfirm}
        />
      </Field>

      <p className="setting-note">
        The current password is required so that a stolen session token alone
        cannot lock you out of your own account.
      </p>

      <div>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Updating…' : 'Update password'}
        </Button>
      </div>
    </form>
  );
}

/* --- notifications ------------------------------------------------------ */

function NotificationsSection(): ReactElement {
  const {preferences, setPreferences} = usePreferences();
  const errors = useApiErrors();

  const save = async (patch: Record<string, boolean>): Promise<void> => {
    errors.clear();
    try {
      setPreferences(await authService.updatePreferences(patch));
    } catch (error) {
      errors.capture(error);
    }
  };

  const rows: {
    key: keyof NotificationPreferences;
    name: string;
    note: string;
  }[] = [
    {
      key: 'notifications_enabled',
      name: 'Notifications',
      note: 'When off, your devices are not pushed to at all.',
    },
    {
      key: 'alert_on_silent',
      name: 'Alert even on silent mode',
      note: 'Play the alert sound even if the device is muted.',
    },
    {key: 'sound_enabled', name: 'Sound', note: 'Ring when the app is open.'},
    {key: 'vibration_enabled', name: 'Vibration', note: 'Vibrate as well as ring.'},
  ];

  return (
    <section className="panel settings-section">
      <h2 className="panel-title">Notifications</h2>

      <ErrorBanner errors={errors.banner} onDismiss={errors.clear} />

      {rows.map(row => (
        <div className="setting-row" key={row.key}>
          <span>
            <span className="setting-name">{row.name}</span>
            <span className="setting-note">{row.note}</span>
          </span>
          <Toggle
            checked={preferences?.[row.key] ?? false}
            onChange={value => void save({[row.key]: value})}
            label={row.name}
            /* Disabled until loaded, rather than showing a guessed state. */
            disabled={preferences === null}
          />
        </div>
      ))}

      <p className="setting-note">
        These are enforced on the server. A device whose owner has notifications
        off is not pushed to, whatever any sender's screen shows. Sound and
        Vibration apply while the app is open; when it is not, Android plays the
        alert itself and only its own notification settings can silence it.
      </p>
    </section>
  );
}

/* --- guests ------------------------------------------------------------- */

function GuestsSection(): ReactElement {
  const {devices, remove} = useDevices();
  const errors = useApiErrors();
  const guests = useMemo(() => devices.filter(device => device.is_guest), [devices]);

  const drop = async (deviceId: string): Promise<void> => {
    errors.clear();
    try {
      await remove(deviceId);
    } catch (error) {
      errors.capture(error);
    }
  };

  return (
    <section className="panel settings-section">
      <h2 className="panel-title">Manage guests</h2>

      <ErrorBanner errors={errors.banner} onDismiss={errors.clear} />

      {guests.length === 0 ? (
        <p className="setting-note">No guest devices on this network.</p>
      ) : (
        guests.map(guest => (
          <div className="setting-row" key={guest.device_id}>
            <span>
              <span className="setting-name">
                {deviceLabel(guest)} <GuestTag />
              </span>
              <span className="setting-note">
                Last heartbeat {relativeTime(guest.last_heartbeat)}
              </span>
            </span>
            <span style={{display: 'flex', alignItems: 'center', gap: 'var(--space-3)'}}>
              <StatusTag status={guest.status} />
              <Button variant="danger" small icon="trash" onClick={() => void drop(guest.device_id)}>
                Remove
              </Button>
            </span>
          </div>
        ))
      )}

      <p className="setting-note">
        A guest joined with an invite code and no account. It receives alerts
        and reports its status, and can do nothing else — it holds a token
        scoped to its own heartbeat, so it cannot list this network or send an
        alert. A removed guest cannot come back without a new invite.
      </p>
    </section>
  );
}

/* --- network ------------------------------------------------------------ */

function NetworkSection(): ReactElement {
  return (
    <section className="panel settings-section">
      <h2 className="panel-title">WiFi networks</h2>

      <p className="setting-note">
        The API does not expose the network record in Phase 1 — no endpoint
        returns its name or router MAC — so there is nothing to show or rename
        here yet.
      </p>

      <div className="setting-row">
        <span>
          <span className="setting-name">Rename network</span>
          <span className="setting-note">{NOT_YET_AVAILABLE}</span>
        </span>
        <Button disabled>Rename</Button>
      </div>

      <p className="setting-note">
        A network belongs to the account that registered on its router first,
        and to nobody else: another account on the same router gets a network
        of its own. Others join yours only with an invite code.
      </p>
    </section>
  );
}

/* --- privacy ------------------------------------------------------------ */

/** The policy inside Settings; shares its sections with the standalone page. */
function PrivacySection(): ReactElement {
  return (
    <section className="panel settings-section legal legal-panel">
      <header className="legal-panel-head">
        <h2>Privacy policy</h2>
        <PolicyDates />
      </header>
      <PolicySections />
    </section>
  );
}

/* --- about -------------------------------------------------------------- */

function AboutSection({onOpenPrivacy}: {onOpenPrivacy: () => void}): ReactElement {
  return (
    <section className="panel settings-section">
      <h2 className="panel-title">About</h2>

      <div className="setting-row">
        <span className="setting-name">Version</span>
        <span className="row-sub">Phase 1</span>
      </div>
      <div className="setting-row">
        <span>
          <span className="setting-name">Terms of service</span>
          {/* Waiting on the document, not an endpoint. */}
          <span className="setting-note">Not written yet.</span>
        </span>
        <Button disabled>View</Button>
      </div>
      <div className="setting-row">
        <span className="setting-name">Privacy policy</span>
        {/* Stays inside Settings; /privacy is for signed-out readers. */}
        <Button onClick={onOpenPrivacy}>View</Button>
      </div>

      <div className="hr" style={{margin: 'var(--space-4) 0 var(--space-2)'}} />

      <h3>Danger zone</h3>
      <div className="setting-row">
        <span>
          <span className="setting-name">Delete account</span>
          <span className="setting-note">
            {NOT_YET_AVAILABLE} Deleting an account has to decide what happens
            to the network it claimed and the guests on it, which is a design
            question and not only a missing route.
          </span>
        </span>
        <Button variant="danger" disabled>
          Delete account
        </Button>
      </div>
    </section>
  );
}
