import { useEffect, useEffectEvent } from 'react';

interface Actions {
  blocked: boolean;
  poster: boolean;
  revealing: boolean;
  final: boolean;
  openHelp: () => void;
  skip: () => void;
  cancel: () => void;
  undo?: () => void;
  draw: () => void;
  move: (direction: -1 | 1) => void;
  decide: () => void;
  choose: (index: number) => void;
}

type Key = Pick<KeyboardEvent, 'code' | 'key' | 'repeat' | 'altKey' | 'ctrlKey' | 'metaKey' | 'preventDefault'>;

export function handlePickerKey(e: Key, actions: Actions, fromButton = false) {
  if (actions.blocked || e.repeat || e.altKey || e.metaKey) return;
  if (e.key === '?' && !e.ctrlKey) {
    e.preventDefault();
    return actions.openHelp();
  }
  if (e.key === 'Escape') return actions.revealing ? actions.skip() : actions.cancel();
  if (e.ctrlKey) {
    if (e.key.toLowerCase() === 'z' && actions.undo) {
      e.preventDefault();
      actions.undo();
    }
    return;
  }
  if (actions.final) return;
  if (e.code === 'Space') {
    // Focused controls own Space. The native click must never cause a second draw.
    if (fromButton) return;
    e.preventDefault();
    return actions.revealing ? actions.skip() : actions.draw();
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (actions.poster) e.preventDefault();
    return actions.move(e.key === 'ArrowLeft' ? -1 : 1);
  }
  if (actions.poster) return;
  if (e.key.toLowerCase() === 'r') actions.decide();
  if (/^[0-9]$/.test(e.key)) actions.choose((+e.key || 10) - 1);
}

export function usePickerShortcuts(actions: Actions) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    if (actions.blocked || target?.closest('input,textarea,select,[contenteditable=true]') ||
        document.querySelector('dialog[open], .pk-appearance:popover-open, .drawer-overlay, .modal-overlay')) return;
    handlePickerKey(e, actions, !!target?.closest('button'));
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
}
