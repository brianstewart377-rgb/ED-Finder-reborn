// A page that is left open beside the game goes along with it: what the plugin
// has sent the site meanwhile shows by itself. The library asks again, and
// nothing while the tab is hidden; here is only how often, and what counts as
// coming back.
import { ApiError } from '@ed-finder/api-client/core';
import { focusManager } from '@tanstack/svelte-query';

const MINUTE = 60_000;

/** For a question about what the game changes: asked again every so many
 * minutes while the page is in view, and when the member comes back to it.
 * What is on the page stays until the new answer is there. */
export const whileOpen = (minutes: number) => ({
  refetchInterval: minutes * MINUTE,
  staleTime: (minutes * MINUTE) / 2,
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

/** By itself the library takes only the first of those two for coming back. */
export const noticeTheWindow = (): void =>
  focusManager.setEventListener((notice) => onComingBack(() => notice()));

/** The sign-in has ended: what was read before may not be shown any more. After
 * any other trouble the page keeps what it has until the next answer. */
export const signInEnded = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 401;
