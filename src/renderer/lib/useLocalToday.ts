import { useSyncExternalStore } from 'react';
import { localDay } from '../../core/cardRarity';

const today = () => localDay(new Date());

// The next civil day can start 23 or 25 hours later. Recheck on resume too:
// a suspended renderer can miss midnight or wake up in a different zone.
export function subscribeLocalDay(notify: () => void) {
  let timer: number;
  function schedule() {
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    timer = window.setTimeout(refresh, midnight.getTime() - now.getTime());
  }
  function refresh() {
    window.clearTimeout(timer);
    schedule();
    notify();
  }
  schedule();
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}

export function useLocalToday() {
  return useSyncExternalStore(subscribeLocalDay, today, today);
}
