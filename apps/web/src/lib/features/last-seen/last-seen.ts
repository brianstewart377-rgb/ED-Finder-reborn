// Where the member was last seen, in words, and whose place it is where they
// have two commanders. The places come from the site
// (apps/api/src/edfinder_api/routers/exobiology.py, last-seen).
import type {
  ExobiologyCommanderSeen,
  ExobiologyLastSeen,
  ExobiologyPlays,
  ExobiologyWhereSeen,
} from '$lib/api/client';
import { ago } from '$lib/features/haul/carrier-link';
import { called } from '$lib/features/pcs/who-sends';
import type { Chosen } from './whose-place';

type Place = Readonly<{ x: number; y: number; z: number }>;

/** One commander, and the system they were last seen in. */
export type Seen = Readonly<{
  system: Readonly<{ id64: string; name: string }>;
  /** None where the galaxy data does not have it. */
  place: Place | null;
  seen_at: string;
  source: ExobiologyLastSeen['source'];
  longest_jump: ExobiologyLastSeen['longest_jump'];
  /** Whose place it is; none where it goes without saying. */
  commander: string | null;
  /** Their Frontier ID. */
  fid: string | null;
  /** Whether they are in the game now, and on which PC; none while it is not known. */
  plays: ExobiologyPlays | null;
  /** When they last mapped or sampled, in milliseconds. */
  explored: number;
}>;

function seenOf(
  one: Omit<ExobiologyWhereSeen, 'commanders'> &
    Partial<ExobiologyCommanderSeen>,
): Seen[] {
  const { system, place, seen_at, source, longest_jump, plays } = one;
  return system
    ? [
        {
          system,
          place: place ?? null,
          seen_at: seen_at ?? '',
          source,
          longest_jump,
          commander: one.commander ?? null,
          fid: one.journal_fid ?? null,
          plays: plays ?? null,
          explored: Date.parse(one.explored_at ?? '') || 0,
        },
      ]
    : [];
}

/** Each of the member's commanders who was seen somewhere, the one seen last
 * first. With one commander it is that one, and nobody is named. */
export function everySeen(answer: ExobiologyWhereSeen | undefined): Seen[] {
  if (!answer) return [];
  const each = (answer.commanders ?? []).flatMap(seenOf);
  return each.length ? each : seenOf(answer);
}

const MINUTE = 60_000;

/** Who plays, in a text of its own: another one with every start and stop. */
const stateOfPlay = (each: readonly Seen[]): string =>
  each
    .map(({ fid, plays }) => `${fid} ${plays?.now} ${plays?.since}`)
    .toSorted()
    .join();

/** One of them is chosen: by name, or for a search, or by the page itself. */
export const chooses = (each: readonly Seen[], fid: string | null): Chosen => ({
  fid,
  during: stateOfPlay(each),
});

/** It stays with the one who was chosen while that one plays, or nobody does, or it
 * is not known. Chosen after they had stopped, for a look at their place, it stays
 * until anybody starts or stops. */
export function staysWith(
  each: readonly Seen[],
  chosen: Chosen | null,
): Seen | null {
  const one = each.find(({ fid }) => fid === chosen?.fid);
  const over =
    one?.plays?.now === false &&
    each.some(({ plays }) => plays?.now) &&
    chosen?.during !== stateOfPlay(each);
  return one && !over ? one : null;
}

/** THE RULE of whose place is gone by: a name that was pressed; else whose this was
 * begun for; else the one who plays, and of two the one who explored last; else
 * whoever was seen last. */
export const goneBy = (
  each: readonly Seen[],
  picked: Chosen | null,
  begun: Chosen | null,
): Seen | null =>
  staysWith(each, picked) ??
  staysWith(each, begun) ??
  each
    .filter(({ plays }) => plays?.now)
    .toSorted((one, other) => other.explored - one.explored)[0] ??
  each[0] ??
  null;

/** Seen no longer than a day ago: by then they may well be somewhere else, and
 * no journal has said so. */
export const isLately = ({ seen_at }: Seen, nowMs: number): boolean =>
  nowMs - Date.parse(seen_at) <= 24 * 60 * MINUTE;

/** So long a place that was heard of is where they are. */
const isThere = ({ seen_at }: Seen, nowMs: number): boolean =>
  nowMs - Date.parse(seen_at) <= 60 * MINUTE;

/** Another one of theirs who plays, or has been seen since something was found for
 * this one: that is said beside it, and nothing else moves. */
export const anotherOne = (
  each: readonly Seen[],
  own: Seen | null,
  foundAt: number,
  nowMs: number,
): Seen | null =>
  each.find(
    (one) =>
      one.fid !== own?.fid &&
      (one.plays?.now ||
        (Date.parse(one.seen_at) > foundAt && isThere(one, nowMs))),
  ) ?? null;

/** They play, and no place of theirs has come for a while: it may be an old one. */
export const placeIsOld = (seen: Seen, nowMs: number): boolean =>
  seen.plays?.now === true && !isThere(seen, nowMs);

/** "playing now", "9 minutes ago", or "playing now, seen 20 hours ago". `here`: their
 * system is the one that is spoken of, "here 9 minutes ago". */
export function lastHeard(seen: Seen, nowMs: number, here = false): string {
  const when = ago(seen.seen_at, nowMs);
  if (!seen.plays?.now) return here ? `here ${when}` : when;
  return placeIsOld(seen, nowMs)
    ? `playing now, ${here ? 'here' : 'seen'} ${when}`
    : `${here ? 'here ' : ''}playing now`;
}

/** What to do where `placeIsOld`. */
export const whyOld = ({ plays, commander }: Seen): string =>
  `No newer place has come from EDMC${plays?.pc ? ` on ${called(plays.pc, commander ? [commander] : [])}` : ''}. If you have jumped since, tick "Tell ED-Finder which system I'm in" there: in EDMC's Settings, on the ED-Finder tab.`;

/** "Test Commander One is playing on the gaming PC". */
function isPlaying({ commander, plays }: Seen): string {
  const on = plays?.pc
    ? ` on ${called(plays.pc, commander ? [commander] : [])}`
    : '';
  return `${commander ? `${commander} is` : 'You are'} playing${on}`;
}

/** "You are in Sol now", "Test Commander One is playing on the gaming PC, in Sol",
 * or "Test Commander One was in Sol 20 hours ago": before the system, and after it. */
export function whereNow(seen: Seen, nowMs: number): [string, string, string] {
  const { commander, system, seen_at, plays } = seen;
  const there = isThere(seen, nowMs);
  const was = `${commander ? `${commander} was` : 'You were'} in`;
  if (plays?.now && commander)
    return there
      ? [`${isPlaying(seen)}, in`, system.name, '']
      : [
          `${isPlaying(seen)}, and was in`,
          system.name,
          ` ${ago(seen_at, nowMs)}`,
        ];
  return there && plays?.now !== false
    ? [`${commander ? `${commander} is` : 'You are'} in`, system.name, ' now']
    : [was, system.name, ` ${ago(seen_at, nowMs)}`];
}

/** Of the system that was just named: "You were seen there 9 minutes ago". It is named
 * again where they play and may be somewhere else by now. */
export const seenThere = (seen: Seen, nowMs: number): string => {
  if (!seen.plays?.now || !seen.commander)
    return `${seen.commander ? `${seen.commander} was` : 'You were'} seen there ${ago(seen.seen_at, nowMs)}`;
  if (!placeIsOld(seen, nowMs)) return `${isPlaying(seen)}, and is there now`;
  const [who, place, when] = whereNow(seen, nowMs);
  return `${who} ${place}${when}`;
};
