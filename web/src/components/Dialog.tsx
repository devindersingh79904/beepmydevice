/**
 * A modal: Escape and backdrop close it, focus is trapped inside and restored
 * on close. Centred, or as the canvas's slide-out panel on the right
 * (`placement="side"`, the alert and device details).
 */

import {useCallback, useEffect, useRef} from 'react';
import type {KeyboardEvent, ReactElement, ReactNode, RefObject} from 'react';

import {Icon} from '@/components/Icon';
import {COMMON_STRINGS} from '@/constants/strings';
import {ICON_SIZE} from '@/utils/constants';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** The action row, flush right. */
  actions?: ReactNode;
  /** `side` slides in from the right edge, full height. */
  placement?: 'center' | 'side';
}

/** Tab from the last focusable wraps to the first, and Shift+Tab the other way. */
function cycleFocus(event: KeyboardEvent<HTMLDivElement>, panel: HTMLElement): void {
  const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (first === undefined || last === undefined) {
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Focuses the panel's first control on open and hands focus back to whatever
 * held it before; returns the key handler that closes on Escape and traps Tab.
 */
function useFocusTrap(
  panelRef: RefObject<HTMLDivElement>,
  onClose: () => void,
): (event: KeyboardEvent<HTMLDivElement>) => void {
  const openerRef = useRef<HTMLElement | null>(null);

  // Captured on first render, before the dialog takes focus, to hand it back.
  if (openerRef.current === null && typeof document !== 'undefined') {
    openerRef.current = document.activeElement as HTMLElement | null;
  }

  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null) {
      return undefined;
    }
    const first = panel.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel).focus();
    const opener = openerRef.current;
    return () => opener?.focus();
  }, [panelRef]);

  return useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      } else if (event.key === 'Tab' && panelRef.current !== null) {
        cycleFocus(event, panelRef.current);
      }
    },
    [onClose, panelRef],
  );
}

export function Dialog({
  title,
  onClose,
  children,
  actions,
  placement = 'center',
}: DialogProps): ReactElement {
  const panelRef = useRef<HTMLDivElement>(null);
  const onKeyDown = useFocusTrap(panelRef, onClose);
  const side = placement === 'side';

  return (
    <div
      className={side ? 'dialog-backdrop dialog-backdrop-side' : 'dialog-backdrop'}
      /* Own clicks only, so a drag out of the panel does not close it. */
      onMouseDown={event => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      onKeyDown={onKeyDown}
    >
      <div
        className={side ? 'dialog dialog-side' : 'dialog'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="dialog-head">
          <h2 className="dialog-title">{title}</h2>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label={COMMON_STRINGS.CLOSE}
          >
            <Icon name="x" size={ICON_SIZE.medium} />
          </button>
        </div>

        <div className="dialog-body">{children}</div>

        {actions !== undefined && <div className="dialog-actions">{actions}</div>}
      </div>
    </div>
  );
}
