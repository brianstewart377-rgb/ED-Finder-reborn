// The words on the Haul page's Carrier button and its carrier link box ("Carrier link", step 3):
// the consent line, one line for each commander's state, and what to say when
// the member comes back from Frontier. Plain functions, so the wording is
// tested without a page.
import type { CarrierLink, CarrierLinkAnswer } from '$lib/api/client';

/** What the member reads before pressing the button. The site sends the
 * wording's number (`consent_version`) with the press and refuses a wording
 * that has changed, so change this text only with that number. */
export const CONSENT_LINE =
  "ED-Finder will keep a locked sign-in key from Frontier for this commander. It uses the key to ask Frontier for the goods on your fleet carrier, at most once every 15 minutes, and only after your EDMC plugin has just reported carrier activity. When you sign in it also reads your commander's name and Frontier ID. A key like this can reach more of your Frontier data than the carrier list, so ED-Finder keeps it locked and never shows it to anyone. Frontier keys last at most about 25 days, so you will be asked to sign in again then. You can remove the key at any time and ED-Finder deletes it at once.";

export const BUTTON_TEXT = "Let ED-Finder read my carrier's goods";

/** "14 minutes ago", counted from `nowMs`. */
export function ago(iso: string, nowMs: number): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return 'a while ago';
  const minutes = Math.max(0, Math.floor((nowMs - then) / 60_000));
  if (minutes < 1) return 'less than a minute ago';
  if (minutes === 1) return '1 minute ago';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

/** The line under a commander's name: how the link stands. */
export function statusLine(link: CarrierLink, nowMs: number): string {
  if (link.state === 'sign_in_needed') {
    return 'Sign in with Frontier again: it no longer accepts the key.';
  }
  if (link.state === 'no_carrier') {
    return 'Frontier says this commander has no fleet carrier.';
  }
  if (link.last_problem === 'frontier_down') {
    return 'Frontier is not answering. ED-Finder will try again later.';
  }
  if (link.last_problem === 'list_unreadable') {
    return 'Frontier’s list could not be read. ED-Finder will try again later.';
  }
  if (link.last_problem === 'carrier_unknown') {
    return 'Frontier’s list came, but ED-Finder has not seen your carrier in the game yet. Open Carrier Management in the game once.';
  }
  if (link.last_read_at) {
    return `Last list ${ago(link.last_read_at, nowMs)}.`;
  }
  return 'Waiting for the first list from Frontier.';
}

/** The short form of `statusLine`, for the Carrier button. */
export function shortStatus(link: CarrierLink, nowMs: number): string {
  if (link.state === 'sign_in_needed') return 'sign in with Frontier again';
  if (link.state === 'no_carrier') return 'no fleet carrier';
  if (link.last_problem === 'frontier_down') return 'Frontier not answering';
  if (link.last_problem === 'list_unreadable') return 'list unreadable';
  if (link.last_problem === 'carrier_unknown') {
    return 'open Carrier Management in the game';
  }
  if (link.last_read_at) return `list ${ago(link.last_read_at, nowMs)}`;
  return 'waiting for the first list';
}

/** Whether the member has to do something about this link. A passing problem
 * (Frontier down, a list that would not read) is not theirs to mend. */
export function needsYou(link: CarrierLink): boolean {
  return (
    link.state === 'sign_in_needed' || link.last_problem === 'carrier_unknown'
  );
}

/** What the page's Carrier button says after "Carrier:", from the Frontier
 * links and from the goods Haul counts on the carrier (whoever told it: Frontier, EDMC or the member). `countedAt` is null while it counts none.
 * `failed` is when the links could not be asked for. */
export function carrierState(
  link: Pick<CarrierLinkAnswer, 'links'> | null,
  countedAt: string | null | undefined,
  failed: boolean,
  nowMs: number,
): { text: string; needsYou: boolean } {
  const links = link?.links ?? [];
  if (links.some(needsYou)) return { text: 'needs you', needsYou: true };
  const waiting = links.find(
    (one) =>
      one.last_problem === 'frontier_down' ||
      one.last_problem === 'list_unreadable',
  );
  if (waiting) return { text: shortStatus(waiting, nowMs), needsYou: false };
  if (countedAt)
    return { text: `updated ${ago(countedAt, nowMs)}`, needsYou: false };
  if (links.length > 0) {
    const one = links.find((each) => each.state !== 'no_carrier') ?? links[0];
    return { text: shortStatus(one, nowMs), needsYou: false };
  }
  return {
    text: failed ? 'could not be checked' : 'not set up',
    needsYou: false,
  };
}

/** The word in the page's address that opens the carrier panel: where
 * "Sign in again" comes back to, because the next step is in the panel. */
export const COME_BACK = 'open';

/** Whether the member has just come back from a sign-in the carrier panel
 * sent them to. */
export function cameBack(search: string, linkCount: number): boolean {
  return (
    new URLSearchParams(search).get('carrier') === COME_BACK ||
    returnedNote(search, linkCount) !== null
  );
}

export interface ReturnedNote {
  kind: 'done' | 'problem';
  text: string;
}

const PROBLEMS: Record<string, string> = {
  not_switched_on:
    'This site cannot keep a Frontier key yet, so nothing was kept.',
  no_key:
    'Frontier did not give a key this time, so nothing was kept. Press the button to try again.',
  no_commander:
    'Frontier did not say which commander signed in, so nothing was kept.',
  failed:
    'Something went wrong while keeping the key, so nothing was kept. Try again in a minute.',
};

/** What to tell a member who has just come back from Frontier, from the page's
 * query (`?carrier=kept`, or `?auth=denied` when they said no there).
 * Nothing when there is nothing to say. `kept` is told only if a link shows,
 * so a page reloaded after removing it does not say it was kept. */
export function returnedNote(
  search: string,
  linkCount: number,
): ReturnedNote | null {
  const query = new URLSearchParams(search);
  const word = query.get('carrier');
  if (word === 'kept') {
    return linkCount > 0
      ? {
          kind: 'done',
          text: 'Kept. ED-Finder will ask Frontier for your carrier’s goods soon after your EDMC plugin reports carrier activity.',
        }
      : null;
  }
  if (word !== null && Object.hasOwn(PROBLEMS, word)) {
    return { kind: 'problem', text: PROBLEMS[word] };
  }
  if (query.get('auth') === 'denied') {
    return {
      kind: 'problem',
      text: 'You did not say yes at Frontier, so nothing was kept.',
    };
  }
  return null;
}
