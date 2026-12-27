// What this phone's browser has to do with messages: whether it can have them, and
// its address with the company behind it. The browser asks the member before it gives
// one. Until they press "On" nothing here is asked for, and nothing is put in place.
import { leaveMemberPhone, type NewPhone } from '$lib/api/client';
import { isApple } from '$lib/as-an-app/install.svelte';

/** Shows a message, and opens its page (static/phone-messages.js). */
const WORKER = '/phone-messages.js';
const WORKER_MS = 10_000;
const LEAVING_MS = 3_000;

export type Address = Pick<
  NewPhone,
  'push_address' | 'phone_key' | 'phone_secret'
>;
/** The member did not say yes when the browser asked. */
export class NotAllowed extends Error {}

export const canHave = (): boolean =>
  typeof window !== 'undefined' &&
  'PushManager' in window &&
  'Notification' in window &&
  'serviceWorker' in navigator;

/** The browser says no for the member, and does not ask them again. */
export const isBlocked = (): boolean =>
  canHave() && Notification.permission === 'denied';

/** By what each says of itself. Chrome comes last: the others say that name too. */
const BROWSERS = [
  ['Samsung Internet', /SamsungBrowser\//u],
  ['Edge', /EdgA?\//u],
  ['Opera', /OPR\//u],
  ['Firefox', /Firefox\//u],
  ['Chrome', /Chrome\//u],
] as const;
export type Browser = (typeof BROWSERS)[number][0];

/** The browser this is, as the phone's own settings name it; null for another. */
export const browserHere = (): Browser | null =>
  BROWSERS.find(([, says]) => says.test(navigator.userAgent))?.[0] ?? null;

/** What the member sees it by, among their phones. */
export function nameHere(): string {
  if (isApple())
    return /iPad/u.test(navigator.userAgent) || navigator.maxTouchPoints > 5
      ? 'iPad'
      : 'iPhone';
  // A tablet's browser likes to say that it is on a PC.
  const kind = /Android/u.test(navigator.userAgent) ? 'Android' : 'Tablet';
  const browser = browserHere();
  return browser ? `${kind}, ${browser}` : kind;
}

async function subscription(): Promise<PushSubscription | null> {
  if (!canHave()) return null;
  const there = await navigator.serviceWorker.getRegistration();
  return (await there?.pushManager.getSubscription()) ?? null;
}

/** SHA-256 of an address: the site says no address, only this. */
export async function knownBy(address: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(address),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** What the site knows this phone by, where the browser has an address. */
export async function here(): Promise<string | null> {
  const has = await subscription();
  return has ? knownBy(has.endpoint) : null;
}

function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (letter) => letter.charCodeAt(0));
}
const isSame = (one: ArrayBuffer | null, other: Uint8Array): boolean =>
  one !== null &&
  one.byteLength === other.length &&
  new Uint8Array(one).every((byte, at) => byte === other[at]);

const within = <T>(ms: number, work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, fail) =>
      setTimeout(() => fail(new Error('no answer')), ms),
    ),
  ]);

/** Asks the member, and gives the phone's address. To be called straight from a
 * press: a browser asks for nothing else. */
export async function switchOnHere(siteKey: string): Promise<Address> {
  if ((await Notification.requestPermission()) !== 'granted')
    throw new NotAllowed();
  await navigator.serviceWorker.register(WORKER);
  const { pushManager } = await within(
    WORKER_MS,
    navigator.serviceWorker.ready,
  );
  const key = bytesOf(siteKey);
  let has = await pushManager.getSubscription();
  // An address is for one key of the site's: with another it is of no use.
  if (has && !isSame(has.options.applicationServerKey, key)) {
    await has.unsubscribe();
    has = null;
  }
  has ??= await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  const { endpoint, keys } = has.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('no address');
  // Some browsers fill the end up with "=", and the site takes it without.
  const bare = (text: string) => text.replace(/=+$/u, '');
  return {
    push_address: endpoint,
    phone_key: bare(keys.p256dh),
    phone_secret: bare(keys.auth),
  };
}

/** Gives the address back: nobody can send to it any more. */
export async function switchOffHere(): Promise<void> {
  if (!canHave()) return;
  await (await subscription())?.unsubscribe();
  await (await navigator.serviceWorker.getRegistration())?.unregister();
}

/** The same for a member who has signed out. It never fails, and it is waited for a few
 * seconds only: a browser may ask the company behind it first, which may not answer. The
 * browser goes on with it by itself. */
export const switchOffSignedOut = (): Promise<void> =>
  within(LEAVING_MS, switchOffHere()).catch(() => undefined);

/** Tells the site that this phone is about to be signed out, and wants no messages. It
 * never keeps the member from signing out: where the site does not hear it, it hears
 * from the company that the address is gone, once that is given back. */
export async function leaveThisPhone(): Promise<void> {
  try {
    const has = await subscription();
    if (has)
      await leaveMemberPhone(has.endpoint, AbortSignal.timeout(LEAVING_MS));
  } catch {
    // Signed out everywhere a moment ago, or the site is away.
  }
}

/** Hears of each message that has come to this phone while the page is open, by its
 * mark, until what it gives back is called. */
export function whenOneComes(tell: (mark: string) => void): () => void {
  if (!canHave()) return () => {};
  const hear = ({ data }: MessageEvent): void => {
    if (typeof data?.phoneMessage === 'string') tell(data.phoneMessage);
  };
  const { serviceWorker } = navigator;
  serviceWorker.addEventListener('message', hear);
  return () => serviceWorker.removeEventListener('message', hear);
}
