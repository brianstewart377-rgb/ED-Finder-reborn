// Whether the page is on a phone, for what stands in another place there. What only
// looks different is for the style sheet.
import { onMount } from 'svelte';

/** As wide as a phone held upright, or a narrow window. Known from the first
 * drawing on: what comes after it would move the page, and coming back to a
 * place in it would miss. It follows when the phone is turned. */
export function createOnPhone(): { readonly current: boolean } {
  const query =
    typeof window === 'undefined'
      ? undefined
      : window.matchMedia?.('(max-width: 40rem)');
  let phone = $state(query?.matches ?? false);
  onMount(() => {
    if (!query) return;
    const look = () => (phone = query.matches);
    look();
    // (Not there in every test's stand-in for it.)
    query.addEventListener?.('change', look);
    return () => query.removeEventListener?.('change', look);
  });
  return {
    get current() {
      return phone;
    },
  };
}
