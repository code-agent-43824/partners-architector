import { type ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

const FOCUSABLE = 'button, input, select, textarea, a[href]';

/** Tab goes round within the dialog instead of on to the page behind it. */
function keepFocusInside(dialog: HTMLElement, event: KeyboardEvent): void {
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (item) => !item.matches(':disabled'),
  );
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const leaving = event.shiftKey ? active === first || active === dialog : active === last;
  if (!first || !last) {
    event.preventDefault();
  } else if (leaving || !dialog.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/**
 * Accessible modal dialog rendered into `document.body`: dims the page,
 * closes on Escape or a click on the backdrop, keeps the focus inside while it
 * is open and gives it back afterwards. Replaces the browser's `window.confirm/prompt`.
 */
export function Modal({ title, onClose, children, footer }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  // Read while rendering: an `autoFocus` field takes the focus before any effect.
  const openerRef = useRef(document.activeElement);

  // Only once, when the dialog opens: repeating this on a re-render would pull
  // the focus out of a field the user is typing in.
  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = openerRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus();
    }
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      } else if (event.key === 'Tab' && dialogRef.current) {
        keepFocusInside(dialogRef.current, event);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="modal-overlay" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={dialogRef}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 className="modal-title">{title}</h2>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-actions">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
