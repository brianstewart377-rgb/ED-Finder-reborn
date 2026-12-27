// Keeps a phone's screen on while the site is in view, for whoever has it
// beside the game. The browser lets the screen go when the page is out of
// view, so it is asked for again each time the page comes back.
import { screenOn } from '$lib/persistence/stores';

/** Whether this browser can do it at all. */
export const canKeepScreenOn = (): boolean =>
  typeof navigator !== 'undefined' && 'wakeLock' in navigator;

/** Follows the member's choice until what it gives back is called. */
export function keepScreenOn(): () => void {
  if (!canKeepScreenOn()) return () => undefined;
  let wanted = false;
  let held: WakeLockSentinel | null = null;
  let asking = false;

  async function follow(): Promise<void> {
    if (!wanted) {
      const before = held;
      held = null;
      await before?.release().catch(() => undefined);
      return;
    }
    if (asking || document.visibilityState !== 'visible') return;
    if (held && !held.released) return;
    asking = true;
    try {
      held = await navigator.wakeLock.request('screen');
    } catch {
      // The battery is low, or the browser will not: the screen goes dark as
      // it always did, and it is asked for again when the page comes back.
      held = null;
    }
    asking = false;
    // Switched off meanwhile.
    if (!wanted) await follow();
  }

  screenOn.hydrate();
  const stop = screenOn.subscribe(({ value }) => {
    wanted = value === 'on';
    void follow();
  });
  const back = () => void follow();
  document.addEventListener('visibilitychange', back);
  return () => {
    stop();
    document.removeEventListener('visibilitychange', back);
    wanted = false;
    void follow();
  };
}
