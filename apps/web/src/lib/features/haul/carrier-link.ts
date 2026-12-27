// The words on the Haul page's Carrier button and its carrier link box ("Carrier link", step 3):
// the consent line, one line for each commander's state, and what to say when
// the member comes back from Frontier. Plain functions, so the wording is
// tested without a page.
import type {
  CarrierLink,
  CarrierLinkAnswer,
  HaulCarrier,
} from '$lib/api/client';

/** The number of the wording below. The page sends it with the press, and the
 * site refuses one that is not in force (CONSENT_VERSION in
 * edfinder_api/haul/frontier_link.py): change the text only with both. */
export const CONSENT_VERSION = 2;

/** What the member reads before pressing the button. */
export const CONSENT_LINE =
  "ED-Finder will keep a locked sign-in key from Frontier for this commander. It uses the key to ask Frontier for the goods and fuel on your fleet carrier, at most once every 15 minutes, and only after your EDMC plugin has just reported carrier activity. When you sign in it also reads your commander's name and Frontier ID. A key like this can reach more of your Frontier data than the carrier list, so ED-Finder keeps it locked and never shows it to anyone. Frontier keys last at most about 25 days, so you will be asked to sign in again then. You can remove the key at any time and ED-Finder deletes it at once.";

export const BUTTON_TEXT = "Let ED-Finder read my carrier's goods and fuel";

/** Asked once of a member whose link is from before the wording named the
 * fuel. */
export const FUEL_QUESTION =
  'Frontier can also tell us how much tritium is in the tank.';
export const FUEL_YES = 'Yes, read that too';

const NO_FUEL_KEY = 'edfinder.haul.carrier-without-fuel';

/** The commanders, by Frontier ID, for whom the member said no to it in this
 * browser. */
export function saidNoToFuel(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): string[] {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(NO_FUEL_KEY) ?? '[]');
    return Array.isArray(kept)
      ? kept.filter((one) => typeof one === 'string')
      : [];
  } catch {
    return [];
  }
}

export function sayNoToFuel(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  journalFid: string,
): string[] {
  const said = [...new Set([...saidNoToFuel(storage), journalFid])];
  try {
    storage?.setItem(NO_FUEL_KEY, JSON.stringify(said));
  } catch {
    // Private windows and full storage: it lasts until the page closes.
  }
  return said;
}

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

/** What Haul counts on the member's carriers, to tell whether an old list
 * matters to "Still to buy". */
export interface Counted {
  carriers: readonly Pick<HaulCarrier, 'commander_name'>[];
  /** When the oldest of the figures counted was taken. */
  at?: string | null;
}

/** What is wrong with a link, and what helps; null when nothing is, or when it
 * is a problem this page has no words for. */
function trouble(link: CarrierLink): string | null {
  if (link.state === 'sign_in_needed')
    return 'Sign in with Frontier again: it no longer accepts the key.';
  switch (link.last_problem) {
    // The site does not know which store an account is from, so this says whom
    // it is known to happen to, and not that this is one of them.
    case 'list_refused':
      return 'Frontier did not give the newest list, as is known to happen with Epic accounts.';
    case 'asking_again':
      return 'You signed in again, so ED-Finder will ask Frontier once more, within about 15 minutes.';
    case 'frontier_down':
      return 'Frontier is not answering. ED-Finder will try again later.';
    case 'list_unreadable':
      return 'Frontier’s list could not be read. ED-Finder will try again later.';
    case 'carrier_unknown':
      return 'Frontier’s list came, but ED-Finder has not seen your carrier in the game yet. Open Carrier Management in the game once.';
    default:
      return null;
  }
}

/** What the member can do about a list that Frontier does not give, in order. */
export const refusedSteps = (link: CarrierLink): string[] => [
  `Start the game as ${link.commander_name ?? 'this commander'}.`,
  'While you are in the game, press Sign in again below.',
];

/** Whether "Still to buy" may be too high because this commander's list is
 * late: nothing is counted on their carrier, or what is counted is no newer
 * than their last list. Not said when it cannot be told. */
function mayBeTooHigh(link: CarrierLink, counted: Counted): boolean {
  const theirs = counted.carriers.some(
    (one) => one.commander_name === link.commander_name,
  );
  if (!theirs) return counted.carriers.every((one) => one.commander_name);
  if (!link.last_read_at) return false;
  return !(Date.parse(counted.at ?? '') > Date.parse(link.last_read_at));
}

/** The line under a commander's name: how the link stands. When something is
 * wrong it also says how old their last list is, since the goods counted on
 * their carrier are that old. */
export function statusLine(
  link: CarrierLink,
  nowMs: number,
  counted: Counted | null = null,
): string {
  if (link.state === 'no_carrier')
    return 'Frontier says this commander has no fleet carrier.';
  const wrong = trouble(link);
  const last = link.last_read_at ? ago(link.last_read_at, nowMs) : null;
  if (!wrong)
    return last
      ? `Last list ${last}.`
      : 'Waiting for the first list from Frontier.';
  const said = [
    wrong,
    last ? `Last list counted ${last}.` : 'No list counted yet.',
  ];
  if (counted && mayBeTooHigh(link, counted))
    said.push('Until the next one, “Still to buy” may be too high.');
  return said.join(' ');
}

/** The short form of `statusLine`, for the Carrier button. */
export function shortStatus(link: CarrierLink, nowMs: number): string {
  if (link.state === 'sign_in_needed') return 'sign in with Frontier again';
  if (link.state === 'no_carrier') return 'no fleet carrier';
  if (link.last_problem === 'list_refused')
    return link.last_read_at
      ? `list is ${ago(link.last_read_at, nowMs).replace(/ ago$/u, ' old')}`
      : 'no list yet';
  if (link.last_problem === 'asking_again') return 'asking Frontier again';
  if (link.last_problem === 'frontier_down') return 'Frontier not answering';
  if (link.last_problem === 'list_unreadable') return 'list unreadable';
  if (link.last_problem === 'carrier_unknown') {
    return 'open Carrier Management in the game';
  }
  if (link.last_read_at) return `list ${ago(link.last_read_at, nowMs)}`;
  return 'waiting for the first list';
}

/** Whether the member has to do something about this link. A passing problem
 * (Frontier down, a list that would not read) is not theirs to mend, and nor
 * is a list Frontier refuses: signing in again may help, or may not. */
export function needsYou(link: CarrierLink): boolean {
  return (
    link.state === 'sign_in_needed' || link.last_problem === 'carrier_unknown'
  );
}

/** Whether Frontier refused this commander's list, which a sign-in while in
 * the game may mend. */
export function isRefused(link: CarrierLink): boolean {
  return link.state === 'ready' && link.last_problem === 'list_refused';
}

/** Whose link it is, as the panel and the button name it. */
export function linkName(link: CarrierLink): string {
  return link.commander_name ?? 'Your commander';
}

export interface CarrierState {
  text: string;
  needsYou: boolean;
  /** Said by a small mark on the button: a list is late that Frontier did not
   * give, or another commander's, while the words are about one that is well. */
  late?: string;
  /** With more than one commander: how each stands, a line each. */
  each?: string;
}

/** What the page's Carrier button says after "Carrier:", from the Frontier
 * links and from the goods Haul counts on the carrier (whoever told it: Frontier, EDMC or the member). `countedAt` is null while it counts none.
 * `failed` is when the links could not be asked for.
 *
 * With more than one commander, trouble is always said by name, so that one
 * who has it never hides one who has not. */
export function carrierState(
  link: Pick<CarrierLinkAnswer, 'links'> | null,
  countedAt: string | null | undefined,
  failed: boolean,
  nowMs: number,
): CarrierState {
  const links = link?.links ?? [];
  if (links.length < 2)
    return oneCarrier(links[0] ?? null, countedAt, failed, nowMs);
  const each = links
    .map((one) => `${linkName(one)}: ${shortStatus(one, nowMs)}`)
    .join('\n');
  const yours = links.filter(needsYou);
  if (yours.length > 0)
    return {
      text:
        yours.length === 1 ? `${linkName(yours[0])} needs you` : 'needs you',
      needsYou: true,
      each,
    };
  const refused = links.filter(isRefused);
  if (refused.length > 0)
    return {
      text:
        refused.length === 1
          ? refused[0].last_read_at
            ? `${linkName(refused[0])}’s ${shortStatus(refused[0], nowMs)}`
            : `no list of ${linkName(refused[0])}’s yet`
          : `${refused.length} lists are old`,
      needsYou: false,
      late: refused
        .map((one) => `${linkName(one)}: Frontier did not give the newest list`)
        .join('. '),
      each,
    };
  const waiting = links.filter(isPassing);
  const well = links.find(
    (one) => one.state === 'ready' && !isPassing(one) && one.last_read_at,
  );
  // The page's own "updated" is as old as its oldest figure, which is the
  // late commander's: so the one who is well is named with their own list.
  if (waiting.length > 0 && well)
    return {
      text: `${linkName(well)}’s ${shortStatus({ ...well, last_problem: null }, nowMs)}`,
      needsYou: false,
      late: waiting
        .map((one) => `${linkName(one)}: ${shortStatus(one, nowMs)}`)
        .join('. '),
      each,
    };
  const one =
    waiting[0] ?? links.find((each) => each.state !== 'no_carrier') ?? links[0];
  return { ...oneCarrier(one, countedAt, failed, nowMs), each };
}

/** Trouble that mends itself, without the member. */
function isPassing(link: CarrierLink): boolean {
  return (
    link.state === 'ready' &&
    (link.last_problem === 'frontier_down' ||
      link.last_problem === 'list_unreadable')
  );
}

function oneCarrier(
  link: CarrierLink | null,
  countedAt: string | null | undefined,
  failed: boolean,
  nowMs: number,
): CarrierState {
  if (link && needsYou(link)) return { text: 'needs you', needsYou: true };
  if (link && isRefused(link))
    return {
      text: shortStatus(link, nowMs),
      needsYou: false,
      late: 'Frontier did not give the newest list',
    };
  if (link && isPassing(link))
    return { text: shortStatus(link, nowMs), needsYou: false };
  if (countedAt)
    return { text: `updated ${ago(countedAt, nowMs)}`, needsYou: false };
  if (link) return { text: shortStatus(link, nowMs), needsYou: false };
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
          text: 'Kept. ED-Finder will ask Frontier for your carrier’s goods and fuel soon after your EDMC plugin reports carrier activity.',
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
