// The first frame and a later selection can fail independently. Time spent in
// a hidden tab or minimized window must not count as a failed presentation.
type Page = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { readonly hidden: boolean };

export function waitForShelfFrame(onTimeout: () => void, page: Page = document, onSlow?: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let slow: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(timer);
    clearTimeout(slow);
    page.removeEventListener('visibilitychange', arm);
  }
  function arm() {
    clearTimeout(timer);
    clearTimeout(slow);
    if (page.hidden) return;
    if (onSlow) slow = setTimeout(() => { if (!page.hidden) onSlow(); }, 1_000);
    timer = setTimeout(() => {
      if (page.hidden) return;
      cancel();
      onTimeout();
    }, 18_000);
  }
  page.addEventListener('visibilitychange', arm);
  arm();
  return cancel;
}

// Each move has its own completion token. Even returning to the same game
// must not let an older GPU frame clear the new selection's deadline.
export function createShelfPresentation(fail: () => void, showWaiting: (waiting: boolean) => void, page: Page = document) {
  let active: (() => void) | undefined;
  let waiting = false;
  function cancel() {
    active?.();
    active = undefined;
    if (waiting) showWaiting(false);
    waiting = false;
  }
  function start() {
    cancel();
    active = waitForShelfFrame(() => {
      cancel();
      fail();
    }, page, () => {
      if (!waiting) showWaiting(true);
      waiting = true;
    });
  }
  function afterFrame(present: () => void) {
    const token = active;
    if (!token) return;
    return () => {
      if (token !== active) return;
      cancel();
      present();
    };
  }
  return { start, cancel, afterFrame, get pending() { return !!active; } };
}
