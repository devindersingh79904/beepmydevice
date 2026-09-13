/** The small shared pieces every screen is built from, styled only by the design system's classes. */

import {useState} from 'react';
import type {ButtonHTMLAttributes, ReactElement, ReactNode} from 'react';

import {Icon} from '@/components/Icon';
import type {IconName} from '@/components/Icon';
import type {ApiError} from '@/types/api';
import type {AlertStatus, Device, DeviceStatus} from '@/types/models';
import {
  ALERT_STATUS_LABEL,
  DEVICE_STATUS_LABEL,
  ICON_SIZE,
  SKELETON_ROWS,
} from '@/utils/constants';
import {batteryLabel, isBatteryLow} from '@/utils/format';

/* --- button ------------------------------------------------------------- */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  icon?: IconName;
  small?: boolean;
  children?: ReactNode;
}

export function Button({
  variant = 'secondary',
  icon,
  small = false,
  children,
  className,
  type = 'button',
  ...rest
}: ButtonProps): ReactElement {
  const classes = ['btn', `btn-${variant}`, small ? 'btn-sm' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <button type={type} className={classes} {...rest}>
      {icon !== undefined && (
        <Icon name={icon} size={small ? ICON_SIZE.small : ICON_SIZE.medium} />
      )}
      {children}
    </button>
  );
}

/* --- field -------------------------------------------------------------- */

interface FieldProps {
  label: string;
  htmlFor: string;
  error?: string;
  children: ReactNode;
}

/** A labelled input with its server-side error, shown as text so it never rests on colour alone. */
export function Field({label, htmlFor, error, children}: FieldProps): ReactElement {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error !== undefined && (
        <span className="field-error" id={`${htmlFor}-error`} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/* --- password ----------------------------------------------------------- */

interface PasswordInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  invalid?: boolean;
  required?: boolean;
}

/** A password field with a reveal toggle, so a typo can be told from a wrong password. */
export function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  invalid = false,
  required = false,
}: PasswordInputProps): ReactElement {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="input-wrap">
      <input
        id={id}
        className={invalid ? 'input input-invalid has-affix' : 'input has-affix'}
        type={revealed ? 'text' : 'password'}
        autoComplete={autoComplete}
        required={required}
        value={value}
        onChange={event => onChange(event.target.value)}
      />
      <button
        type="button"
        className="input-reveal"
        onClick={() => setRevealed(current => !current)}
        aria-label={revealed ? 'Hide password' : 'Show password'}
        aria-pressed={revealed}
        // Tab goes from the password straight to Submit.
        tabIndex={-1}
      >
        <Icon name={revealed ? 'eye-off' : 'eye'} size={ICON_SIZE.medium} />
      </button>
    </div>
  );
}

/* --- banner ------------------------------------------------------------- */

/** The error banner. Renders every entry, each with its public error code. */
export function ErrorBanner({
  errors,
  onDismiss,
}: {
  errors: ApiError[];
  onDismiss?: () => void;
}): ReactElement | null {
  if (errors.length === 0) {
    return null;
  }

  return (
    <div className="banner" role="alert">
      <Icon name="info" size={ICON_SIZE.medium} />
      <ul className="banner-list">
        {errors.map(error => (
          <li key={`${error.code}-${error.message}`}>
            {error.message} <span className="banner-code">({error.code})</span>
          </li>
        ))}
      </ul>
      {onDismiss !== undefined && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onDismiss}
          aria-label="Dismiss"
        >
          <Icon name="x" size={ICON_SIZE.small} />
        </button>
      )}
    </div>
  );
}

/* --- tags --------------------------------------------------------------- */

/** A device's status. Always worded: ONLINE and the guest badge share the accent. */
export function StatusTag({status}: {status: DeviceStatus}): ReactElement {
  const className =
    status === 'ONLINE' ? 'tag tag-accent' : status === 'UNKNOWN' ? 'tag tag-unknown' : 'tag tag-neutral';

  return (
    <span className={className}>
      {DEVICE_STATUS_LABEL[status]}
      {status === 'UNKNOWN' && (
        <span className="sr-only"> — this device answered from a different WiFi network</span>
      )}
    </span>
  );
}

export function AlertStatusTag({status}: {status: AlertStatus}): ReactElement {
  return (
    <span className={status === 'FAILED' ? 'tag tag-outline' : 'tag tag-accent'}>
      {ALERT_STATUS_LABEL[status]}
    </span>
  );
}

/** Accent, not warning: a guest is a normal participant on the network. */
export function GuestTag(): ReactElement {
  return <span className="tag tag-accent">Guest</span>;
}

/* --- battery ------------------------------------------------------------ */

/** The battery meter: low in the accent, everything else plain ink. */
export function Battery({level}: {level: number | null}): ReactElement {
  const width = level === null ? 0 : Math.max(0, Math.min(100, level));

  return (
    <div className="battery">
      <div className="battery-track" aria-hidden>
        <div
          className={isBatteryLow(level) ? 'battery-fill is-low' : 'battery-fill'}
          style={{width: `${width}%`}}
        />
      </div>
      <span className="battery-text">{batteryLabel(level)}</span>
    </div>
  );
}

/* --- toggle & checkbox --------------------------------------------------- */

interface ToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}

/** A square switch. `role="switch"` so it is announced as one. */
export function Toggle({checked, onChange, label, disabled = false}: ToggleProps): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={checked ? 'toggle is-on' : 'toggle'}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" />
    </button>
  );
}

interface CheckboxProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  /** `ink` for selection, `accent` for agreement (the register consent box). */
  tone?: 'ink' | 'accent';
}

/** Smaller than the icon scale's floor. */
const CHECK_TICK_SIZE = 12;

export function Checkbox({
  checked,
  onChange,
  label,
  disabled = false,
  tone = 'ink',
}: CheckboxProps): ReactElement {
  const classes = ['check', checked ? 'is-on' : '', tone === 'accent' ? 'check-accent' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={classes}
      onClick={() => onChange(!checked)}
    >
      {checked && <Icon name="check" size={CHECK_TICK_SIZE} />}
    </button>
  );
}

/* --- states -------------------------------------------------------------- */

/** The empty state: what is missing, and the one thing to do about it. */
export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}): ReactElement {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      <p className="empty-body">{body}</p>
      {action}
    </div>
  );
}

/** Placeholder rows rather than a spinner, so the page does not jump when data lands. */
export function SkeletonRows({
  rows = SKELETON_ROWS,
  columns,
}: {
  rows?: number;
  columns: number;
}): ReactElement {
  return (
    <tbody>
      {Array.from({length: rows}, (_, row) => (
        <tr key={row}>
          {Array.from({length: columns}, (__, column) => (
            <td key={column}>
              <div className="skeleton" style={{height: 14, width: column === 0 ? '60%' : '40%'}} />
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

/* --- stat tile ----------------------------------------------------------- */

export function Stat({
  label,
  value,
  note,
  icon,
  muted = false,
  small = false,
}: {
  label: string;
  value: string;
  note?: string;
  icon?: IconName;
  muted?: boolean;
  small?: boolean;
}): ReactElement {
  return (
    <div className="stat">
      <div>
        <p className="stat-label">{label}</p>
        <p className={small ? 'stat-value stat-value-sm' : 'stat-value'}>{value}</p>
        {note !== undefined && <p className="stat-note">{note}</p>}
      </div>
      {icon !== undefined && (
        <span className={muted ? 'stat-icon stat-icon-muted' : 'stat-icon'}>
          <Icon name={icon} size={ICON_SIZE.xlarge} />
        </span>
      )}
    </div>
  );
}

/** A device's name over its platform. */
export function DeviceCell({device}: {device: Device}): ReactElement {
  const name = device.device_name?.trim();
  return (
    <div>
      <div className="row-title">
        {name !== undefined && name !== '' ? name : 'Unnamed device'}{' '}
        {device.is_guest && <GuestTag />}
      </div>
      {device.device_os_version !== null && (
        <div className="row-sub">{device.device_os_version}</div>
      )}
    </div>
  );
}
