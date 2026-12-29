import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';

function keepFocus(event: KeyboardEvent<HTMLDialogElement>) {
  event.stopPropagation();
  const dialog = event.currentTarget;
  if (event.key !== 'Tab' || event.defaultPrevented || document.activeElement?.closest('dialog') !== dialog) return;

  // Chromium can move focus to the window chrome at either end of a modal.
  // Leave navigation between controls (including native inputs) to the browser.
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
    'button, a[href], input, select, textarea, summary, [tabindex], [contenteditable="true"]',
  )).filter((el) =>
    el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
    el.closest('dialog') === dialog && el.checkVisibility({ visibilityProperty: true }),
  );
  const first = controls[0];
  const last = controls.at(-1);
  if (document.activeElement === dialog || document.activeElement === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

// A nested native panel may be removed before its passive effect calls close().
// Only repair a lost focus, leaving the browser's own restoration untouched.
function rememberPanelTrigger(event: FocusEvent<HTMLDialogElement>) {
  const { currentTarget: dialog, target, relatedTarget } = event;
  if (!dialog.open || target.closest('dialog') !== dialog || !(relatedTarget instanceof HTMLElement)) return;
  const panel = relatedTarget.closest('dialog:modal');
  if (!panel || panel === dialog) return;
  panel.addEventListener('beforetoggle', () => {
    queueMicrotask(() => {
      if (dialog.open && document.activeElement === document.body) {
        (target.isConnected ? target : dialog).focus({ preventScroll: true });
      }
    });
  }, { once: true });
}

export function Modal({
  title,
  onClose,
  children,
  wide = false,
  size = 'md',
  returnFocusRef,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const active = document.activeElement;
    const trigger = returnFocusRef?.current ?? active;
    const parent = active?.closest('dialog');
    dialog.showModal();
    if (!dialog.contains(document.activeElement)) dialog.focus();
    return () => {
      dialog.close();
      // Wait for React to finish removing nested dialogs and re-enabling triggers.
      queueMicrotask(() => {
        if (dialog.open) return;
        if (trigger instanceof HTMLElement && trigger.isConnected && trigger !== document.activeElement) {
          trigger.focus({ preventScroll: true });
        }
        if (document.activeElement === document.body && parent?.open) parent.focus({ preventScroll: true });
      });
    };
  }, [returnFocusRef]);

  const sizeClass = wide ? 'modal-xl' : `modal-${size}`;
  return (
    <dialog
      ref={ref}
      className="modal-overlay modal-dialog"
      aria-modal="true"
      aria-label={title}
      onBlur={rememberPanelTrigger}
      onKeyDown={keepFocus}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`modal-panel ${sizeClass}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </dialog>
  );
}
