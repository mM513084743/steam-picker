/** Call from a layout effect so close() runs while the dialog is still connected. */
export function openDialog(dialog: HTMLDialogElement, returnTo?: HTMLElement | null) {
  const active = document.activeElement;
  const trigger = returnTo ?? active;
  const parent = active?.closest('dialog');
  dialog.showModal();
  if (!dialog.contains(document.activeElement)) dialog.focus();
  return () => {
    dialog.close();
    // Hidden native windows and a just re-enabled trigger may miss automatic restoration.
    queueMicrotask(() => {
      if (dialog.open) return;
      if (trigger instanceof HTMLElement && trigger.isConnected && trigger !== document.activeElement) {
        // On a card the action row is hidden while focus and pointer are both
        // outside it. Re-enter via the card before focusing its original action.
        if (trigger.matches('.pk-foot button') && getComputedStyle(trigger).visibility === 'hidden') {
          trigger.closest('.pk-card-front')?.querySelector<HTMLElement>('.pk-pick')?.focus({ preventScroll: true });
        }
        trigger.focus({ preventScroll: true });
      }
      if (document.activeElement === document.body && parent?.open) parent.focus({ preventScroll: true });
    });
  };
}
