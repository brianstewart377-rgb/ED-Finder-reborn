// A page that is left open beside the game goes along with it: what the plugin
// has sent the site meanwhile shows by itself. The site is asked what has changed
// (pulse.ts), and a question says here which changes it goes with. What counts as
// coming back is here too. Nothing is asked while the tab is hidden.
import { ApiError } from '@ed-finder/api-client/core';
import { focusManager } from '@tanstack/svelte-query';
import {
  AT_LEAST_EVERY_MS,
  goesWith,
  lookAtTheOld,
  lookNow,
  type Goes,
} from './pulse';

/** For a question about what the game changes: asked again when something of
 * these kinds has changed, and every quarter of an hour for what the site cannot
 * tell. What is on the page stays until the new answer is there. */
export const whileOpen = (goes: Goes) => ({
  ...goesWith(goes),
  refetchInterval: AT_LEAST_EVERY_MS,
  staleTime: AT_LEAST_EVERY_MS / 2,
  refetchOnWindowFocus: true,
});

/** Calls `back` when the member comes back to the page: to its tab, or from the
 * game to the browser's window, which stood beside it in view all along. */
export function onComingBack(back: () => void): () => void {
  const look = () => {
    if (document.visibilityState === 'visible') back();
  };
  document.addEventListener('visibilitychange', look);
  window.addEventListener('focus', look);
  return () => {
    document.removeEventListener('visibilitychange', look);
    window.removeEventListener('focus', look);
  };
}

/** By itself the library takes only the first of those two for coming back. The
 * site is asked first what has changed: then nothing is asked twice. */
export const noticeTheWindow = (): void =>
  focusManager.setEventListener((notice) =>
    onComingBack(() => {
      void lookNow().then(() => {
        notice();
        lookAtTheOld();
      });
    }),
  );

// The boxes a member types into. A tick box or a drop-down keeps the focus once it
// has been clicked, but nothing is being typed in it.
const TEXT_BOXES =
  'textarea, input:is([type="text"], [type="search"], [type="number"], [type="email"], [type="url"], [type="tel"], [type="password"], :not([type]))';
/** They are typing in a box: what would take that from them has to wait. Not when
 * they have gone back to the game and left the cursor in one. */
export const isTyping = (): boolean =>
  document.hasFocus() && Boolean(document.activeElement?.matches(TEXT_BOXES));

/** The sign-in has ended: what was read before may not be shown any more. After
 * any other trouble the page keeps what it has until the next answer. */
export const signInEnded = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 401;
