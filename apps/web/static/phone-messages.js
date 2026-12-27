// Shows the messages that ED-Finder sends to this phone, and opens the page a
// message is about when it is pressed. It is there only on a phone where a member
// switched messages on (src/lib/phone-messages), and it does nothing else: it
// takes no page and no file on its way, so nothing of the site is ever kept old by it.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const midnight = (date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());
const inWordsOf = (how) => new Intl.DateTimeFormat('en-GB', how);

/** What a message says by now. A phone that was off gets it up to two days late: the
 * time in it is when the carrier could jump (`since`), or when the claim runs out
 * (`ends`). One without a time says what it says. */
function byNow({ says = 'ED-Finder has news', since, ends }) {
  const now = new Date();
  const at = new Date((ends ?? since) * 1000);
  const days = Math.round((midnight(at) - midnight(now)) / DAY);
  if (ends && days < 2) {
    if (days === 1) return 'Your claim runs out tomorrow';
    return days === 0 ? 'Your claim runs out today' : 'Your claim has run out';
  }
  if (since && now - at > 10 * MINUTE) {
    const time = inWordsOf({ hour: '2-digit', minute: '2-digit' }).format(at);
    const day =
      days === 0
        ? ''
        : days === -1
          ? ' yesterday'
          : ` on ${inWordsOf({ weekday: 'long' }).format(at)}`;
    return `Your carrier could jump again from ${time}${day}`;
  }
  return says;
}

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  let said = {};
  try {
    said = event.data.json();
  } catch {
    // The phone wants something shown for each one that comes.
  }
  const { opens = '/', mark } = said;
  const shown = self.registration.showNotification(byNow(said), {
    // One that comes a second time takes the place of the first, without a sound.
    tag: mark,
    icon: '/assets/app/icon-192.png',
    data: { opens },
  });
  // Account says of a test that it has come.
  const told = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((pages) => {
      for (const page of pages) page.postMessage({ phoneMessage: mark });
    });
  event.waitUntil(Promise.all([shown, told]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // A page of this site, whatever was sent.
  const wanted = new URL(event.notification.data?.opens ?? '/', self.location);
  const page =
    wanted.origin === self.location.origin
      ? wanted
      : new URL('/', self.location);
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((pages) => {
        // One that is open there already comes to the front. Another page may have
        // something half typed in it, and is left alone.
        const open = pages.find(
          (one) => new URL(one.url).pathname === page.pathname,
        );
        return open ? open.focus() : self.clients.openWindow(page.href);
      }),
  );
});
