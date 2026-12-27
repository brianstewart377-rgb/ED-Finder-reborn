// Whether the page is on a phone, for what stands in another place there. What only
// looks different is for the style sheet.
import { onMount } from 'svelte';

/** As wide as a phone held upright, or a narrow window. Not before the page is
 * there, and it follows when the phone is turned. */
export function createOnPhone(): { readonly current: boolean } {
  let phone = $state(false);
  onMount(() => {
    const query = window.matchMedia?.('(max-width: 40rem)');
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
