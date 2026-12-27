// A phone with messages on belongs to the sign-in it has: ended from another device,
// that takes the messages along. So the site is told once each time it is opened on such
// a phone. Any other browser, which is nearly all, has nothing in place and asks nothing.
import { openedOnMemberPhone } from '$lib/api/client';
import { auth } from '$lib/auth/auth';

async function tell(): Promise<void> {
  const there = await navigator.serviceWorker?.getRegistration();
  const has = await there?.pushManager?.getSubscription();
  if (has) await openedOnMemberPhone(has.endpoint);
}

/** From now until what it gives back is called. */
export function sayStillHere(): () => void {
  let told: string | undefined;
  return auth.subscribe(({ user }) => {
    if (!user || user.account_id === told) return;
    told = user.account_id;
    // Not heard this time: the next time the site is opened it is.
    tell().catch(() => undefined);
  });
}
