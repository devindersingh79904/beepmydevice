/**
 * Settings. The canvas also draws a display name and a profile photo; the API
 * serves neither, so they are left out rather than drawn disabled (FEAT-008).
 * The network, with Rename for its admin, is `NetworkSection` (FEAT-009).
 */

import {useEffect, useState} from 'react';
import type {FormEvent, ReactElement} from 'react';

import {DeleteAccountDialog} from '@/components/DeleteAccountDialog';
import {Button, Field} from '@/components/primitives';
import {
  DELETE_ACCOUNT_STRINGS,
  INVITE_STRINGS,
  LEGAL_STRINGS,
  MEMBER_STRINGS,
  NETWORK_STRINGS,
  SETTINGS_STRINGS as T,
} from '@/constants/strings';
import {useAuth} from '@/contexts/AuthContext';
import {getProfile, updateProfile} from '@/services/auth.service';
import {LEGAL, LEGAL_DOCUMENT_IDS} from '@/legal/documents';
import {GuestsSection} from '@/pages/GuestsSection';
import {InvitesSection} from '@/pages/InvitesSection';
import {MembersSection} from '@/pages/MembersSection';
import {NetworkSection} from '@/pages/NetworkSection';
import {NotificationsSection} from '@/pages/NotificationsSection';
import {PasswordSection} from '@/pages/PasswordSection';
import {shortDate} from '@/utils/format';

type Section =
  | 'account'
  | 'password'
  | 'notifications'
  | 'guests'
  | 'invites'
  | 'members'
  | 'network'
  | 'about';

const SECTIONS: {id: Section; label: string; render: () => ReactElement}[] = [
  {id: 'account', label: T.SECTION_ACCOUNT, render: () => <AccountSection />},
  {id: 'password', label: T.SECTION_PASSWORD, render: () => <PasswordSection />},
  {id: 'notifications', label: T.SECTION_NOTIFICATIONS, render: () => <NotificationsSection />},
  {id: 'guests', label: T.SECTION_GUESTS, render: () => <GuestsSection />},
  {id: 'invites', label: INVITE_STRINGS.NAV_LABEL, render: () => <InvitesSection />},
  {id: 'members', label: MEMBER_STRINGS.NAV_LABEL, render: () => <MembersSection />},
  {id: 'network', label: NETWORK_STRINGS.NAV_LABEL, render: () => <NetworkSection />},
  {id: 'about', label: T.SECTION_ABOUT, render: () => <AboutSection />},
];

export function SettingsPage(): ReactElement {
  const [section, setSection] = useState<Section>('account');
  const shown = SECTIONS.find(entry => entry.id === section) ?? SECTIONS[0];

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label={T.NAV_LABEL}>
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
      <div className="settings-panels">{shown?.render()}</div>
    </div>
  );
}

/* --- account ------------------------------------------------------------ */

function ProfileNameForm(): ReactElement {
  const [displayName, setDisplayName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    void getProfile()
      .then(profile => {
        if (active) {
          setDisplayName(profile.display_name ?? '');
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setSaved(false);
    try {
      const updated = await updateProfile(displayName.trim() || null);
      setDisplayName(updated.display_name ?? '');
      setSaved(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="setting-form" onSubmit={e => void onSubmit(e)}>
      <Field label={T.DISPLAY_NAME_LABEL} htmlFor="profile-display-name">
        <input
          id="profile-display-name"
          className="input"
          value={displayName}
          placeholder={T.DISPLAY_NAME_PLACEHOLDER}
          onChange={e => setDisplayName(e.target.value)}
        />
      </Field>
      <div className="setting-row">
        <Button type="submit" disabled={saving}>
          {saving ? T.SAVING_PROFILE : T.SAVE_PROFILE}
        </Button>
        {saved && <span className="setting-note">{T.PROFILE_SAVED}</span>}
      </div>
    </form>
  );
}

function AccountSection(): ReactElement {
  const {session} = useAuth();
  const [deleting, setDeleting] = useState(false);

  return (
    <section className="panel settings-section">
      <h2 className="panel-title">{T.ACCOUNT_TITLE}</h2>
      <ProfileNameForm />
      <Field label={T.EMAIL_LABEL} htmlFor="profile-email">
        <input id="profile-email" className="input" value={session?.email ?? ''} disabled />
      </Field>
      <p className="setting-note">{T.EMAIL_NOTE}</p>
      {session !== null && (
        <p className="setting-note">{T.sessionExpires(shortDate(session.expires_at))}</p>
      )}

      <div className="hr hr-section" />

      <h3>{DELETE_ACCOUNT_STRINGS.DANGER_ZONE}</h3>
      <div className="setting-row">
        <span>
          <span className="setting-name">{DELETE_ACCOUNT_STRINGS.NAME}</span>
          <span className="setting-note">{DELETE_ACCOUNT_STRINGS.NOTE}</span>
        </span>
        <Button variant="danger" onClick={() => setDeleting(true)}>
          {DELETE_ACCOUNT_STRINGS.BUTTON}
        </Button>
      </div>
      {deleting && <DeleteAccountDialog onClose={() => setDeleting(false)} />}
    </section>
  );
}

/* --- about -------------------------------------------------------------- */

function AboutSection(): ReactElement {
  return (
    <section className="panel settings-section">
      <h2 className="panel-title">{T.ABOUT_TITLE}</h2>
      <div className="setting-row">
        <span className="setting-name">{T.VERSION}</span>
        <span className="row-sub">{T.VERSION_VALUE}</span>
      </div>
      {/* The public pages themselves, so Settings never shows a second copy. */}
      {LEGAL_DOCUMENT_IDS.map(id => {
        const doc = LEGAL.documents[id];
        return (
          <div className="setting-row" key={id}>
            <span>
              <span className="setting-name">{doc.title}</span>
              <span className="setting-note">{doc.summary}</span>
            </span>
            <a href={doc.path} target="_blank" rel="noreferrer" className="btn btn-secondary">
              {LEGAL_STRINGS.VIEW}
              <span className="sr-only"> {LEGAL_STRINGS.OPENS_IN_NEW_TAB}</span>
            </a>
          </div>
        );
      })}
    </section>
  );
}
