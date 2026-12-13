/** The small shared pieces every screen is built from, styled only by the design system's classes. */

import {useCallback, useEffect, useRef, useState} from 'react';
import type {ButtonHTMLAttributes, ReactElement, ReactNode} from 'react';

import {Icon} from '@/components/Icon';
import type {IconName} from '@/components/Icon';
import {
  ALERT_STATUS_LABEL,
  COMMON_STRINGS,
  DELIVERY_STATUS_LABEL,
  DEVICE_STATUS_LABEL,
} from '@/constants/strings';
import type {ApiError} from '@/types/api';
import type {AlertStatus, DeliveryStatus, Device, DeviceStatus} from '@/types/models';
import {BANNER_AUTO_DISMISS_MS, ICON_SIZE, SKELETON_ROWS} from '@/utils/constants';
import {batteryLabel, deviceLabel, isBatteryLow} from '@/utils/format';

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
        aria-label={revealed ? COMMON_STRINGS.HIDE_PASSWORD : COMMON_STRINGS.SHOW_PASSWORD}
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

/**
 * What a list of errors says, independent of which array carries it: owners
 * may rebuild an equal array on any render (a context refetch, a `useMemo`
 * that recomputes), and that is not a new failure. NUL cannot occur in a code,
 * field or message from the API, so two different lists never share a key.
 */
export function errorsSignature(errors: readonly ApiError[]): string {
  return errors.map(error => `${error.code}\u0000${error.field ?? ''}\u0000${error.message}`).join('\u0001');
}

/**
 * The error banner. Renders every entry, each with its public error code, and
 * closes itself `BANNER_AUTO_DISMISS_MS` after its errors last changed, as the
 * error contract requires of every non-field error (FE-009). This timer is the
 * only one: dismissing, by hand or by time, calls `onDismiss` if given, which a
 * `useApiErrors` owner wires to `dismissBanner` so its field errors stay.
 *
 * "Changed" is by content ({@link errorsSignature}), not array identity, so a
 * re-render with an equal array neither re-opens a closed banner nor restarts
 * the timer. The same errors show again once the list has been empty in
 * between, which is how every owner reports a new failure: `useApiErrors`
 * empties on dismiss and on submit, and the list contexts empty on success.
 */
export function ErrorBanner({
  errors,
  onDismiss,
}: {
  errors: ApiError[];
  onDismiss?: () => void;
}): ReactElement | null {
  const signature = errorsSignature(errors);
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const [previousSignature, setPreviousSignature] = useState(signature);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  // Any change of errors re-arms the banner, so A, B, A shows A again and a
  // failure repeated after an emptied list shows again (state adjusted during
  // render, as React advises).
  if (signature !== previousSignature) {
    setPreviousSignature(signature);
    setHiddenFor(null);
  }

  const dismiss = useCallback((): void => {
    setHiddenFor(signature);
    onDismissRef.current?.();
  }, [signature]);

  const hidden = hiddenFor === signature;

  // Not once closed: a hand-dismissed banner must not report a second dismissal.
  useEffect(() => {
    if (signature === '' || hidden) {
      return undefined;
    }
    const timer = window.setTimeout(dismiss, BANNER_AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [signature, hidden, dismiss]);

  if (errors.length === 0 || hidden) {
    return null;
  }

  return (
    <div className="banner" role="alert">
      <Icon name="info" size={ICON_SIZE.medium} />
      <ul className="banner-list">
        {errors.map((error, index) => (
          // Two entries may share a code and message (one per field); the index keeps both.
          <li key={`${index}-${error.code}`}>
            {error.message} <span className="banner-code">({error.code})</span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={dismiss}
        aria-label={COMMON_STRINGS.DISMISS}
      >
        <Icon name="x" size={ICON_SIZE.small} />
      </button>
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
        <span className="sr-only">{COMMON_STRINGS.UNKNOWN_STATUS_NOTE}</span>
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

/**
 * One target's delivery, styled as the canvas's alert details: reached in the
 * accent, failed outlined, and pending or suppressed (notifications off, not a
 * failure) neutral.
 */
export function DeliveryStatusTag({status}: {status: DeliveryStatus}): ReactElement {
  const className =
    status === 'SENT' || status === 'RECEIVED'
      ? 'tag tag-accent'
      : status === 'FAILED'
        ? 'tag tag-outline'
        : 'tag tag-neutral';

  return <span className={className}>{DELIVERY_STATUS_LABEL[status]}</span>;
}

/** Accent, not warning: a guest is a normal participant on the network. */
export function GuestTag(): ReactElement {
  return <span className="tag tag-accent">{COMMON_STRINGS.GUEST}</span>;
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
              <div className={column === 0 ? 'skeleton skeleton-cell is-wide' : 'skeleton skeleton-cell'} />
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
  return (
    <div>
      <div className="row-title">
        {deviceLabel(device)} {device.is_guest && <GuestTag />}
      </div>
      {device.device_os_version !== null && (
        <div className="row-sub">{device.device_os_version}</div>
      )}
    </div>
  );
}

/* --- detail row ------------------------------------------------------------ */

/** One "name: value" line of a details panel. */
export function DetailRow({label, children}: {label: string; children: ReactNode}): ReactElement {
  return (
    <div className="setting-row">
      <span className="setting-name">{label}</span>
      <span className="detail-value">{children}</span>
    </div>
  );
}
