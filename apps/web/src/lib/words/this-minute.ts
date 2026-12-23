import { createSubscriber } from 'svelte/reactivity';

const everyHalfMinute = createSubscriber((again) => {
  const timer = setInterval(again, 30_000);
  return () => clearInterval(timer);
});

/** Now, for words like "seen 12 minutes ago". A component that uses it says
 *  them again every half minute while it is on the page, so that a page left
 *  open does not go on saying 12. */
export function thisMinute(): Date {
  everyHalfMinute();
  return new Date();
}
