import { useLayoutEffect, useRef, type RefObject } from 'react';

// Chromium drops focus when a pending desktop action disables its button.
// Only repair that loss. A new dialog, heading or user choice takes priority.
export function useActionFocus(busy: boolean) {
  const pending = useRef<{
    button: HTMLButtonElement;
    fallback: RefObject<HTMLElement | null>;
  } | null>(null);

  useLayoutEffect(() => {
    if (busy || !pending.current) return;
    const { button, fallback } = pending.current;
    pending.current = null;
    if (document.activeElement !== document.body) return;
    (button.isConnected && !button.disabled ? button : fallback.current)?.focus();
  });

  return (fallback: RefObject<HTMLElement | null> | null) => {
    const button = document.activeElement;
    pending.current = fallback && button instanceof HTMLButtonElement ? { button, fallback } : null;
  };
}
