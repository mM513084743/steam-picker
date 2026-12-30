// The first frame and a later selection can fail independently. Time spent in
// a hidden tab or minimized window must not count as a failed presentation.
type Page = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { readonly hidden: boolean };

export function waitForShelfFrame(onTimeout: () => void, page: Page = document) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(timer);
    page.removeEventListener('visibilitychange', arm);
  }
  function arm() {
    clearTimeout(timer);
    if (page.hidden) return;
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
