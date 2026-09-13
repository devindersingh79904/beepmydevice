/** A modal: Escape and backdrop close it, focus is trapped inside and restored on close. */

import {useCallback, useEffect, useRef} from 'react';
import type {ReactElement, ReactNode} from 'react';

import {Icon} from '@/components/Icon';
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
}

export function Dialog({title, onClose, children, actions}: DialogProps): ReactElement {
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Captured on first render, before the dialog takes focus, to hand it back.
  if (openerRef.current === null && typeof document !== 'undefined') {
    openerRef.current = document.activeElement as HTMLElement | null;
  }

  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null) {
      return;
    }

    const first = panel.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel).focus();

    const opener = openerRef.current;
    return () => opener?.focus();
  }, []);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const panel = panelRef.current;
      if (panel === null) {
        return;
      }

      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) {
        return;
      }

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
    },
    [onClose],
  );

  return (
    <div
      className="dialog-backdrop"
      /* Own clicks only, so a drag out of the panel does not close it. */
      onMouseDown={event => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      onKeyDown={onKeyDown}
    >
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={panelRef}
      >
        <div style={{display: 'flex', alignItems: 'center', gap: 'var(--space-3)'}}>
          <h2 className="dialog-title" style={{flex: 1}}>
            {title}
          </h2>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close">
            <Icon name="x" size={ICON_SIZE.medium} />
          </button>
        </div>

        <div className="dialog-body">{children}</div>

        {actions !== undefined && <div className="dialog-actions">{actions}</div>}
      </div>
    </div>
  );
}
