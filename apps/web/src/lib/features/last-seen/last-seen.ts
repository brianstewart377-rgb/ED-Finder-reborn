// Where the member was last seen, in words, and whose place it is where they
// have two commanders. The places come from the site
// (apps/api/src/edfinder_api/routers/exobiology.py, last-seen).
import type { ExobiologyLastSeen, ExobiologyWhereSeen } from '$lib/api/client';
import { ago } from '$lib/features/haul/carrier-link';
import type { Begun, Picked } from './whose-place';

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
}>;

function seenOf(
  one: Omit<ExobiologyWhereSeen, 'commanders'>,
  commander: string | null = null,
  fid: string | null = null,
): Seen[] {
  const { system, place, seen_at, source, longest_jump } = one;
  return system
    ? [
        {
          system,
          place: place ?? null,
          seen_at: seen_at ?? '',
          source,
          longest_jump,
          commander,
          fid,
        },
      ]
    : [];
}

/** Each of the member's commanders who was seen somewhere, the one seen last
 * first. With one commander it is that one, and nobody is named. */
export function everySeen(answer: ExobiologyWhereSeen | undefined): Seen[] {
  if (!answer) return [];
  const each = (answer.commanders ?? []).flatMap((one) =>
    seenOf(one, one.commander, one.journal_fid),
  );
  return each.length ? each : seenOf(answer);
}

const MINUTE = 60_000;
/** So long something that was pressed stays with its commander by itself: a
 * name that was picked, a list they fly along. */
const PRESSED_HOLDS_MS = 60 * MINUTE;
/** The same for a list that nobody has pressed. */
const UNPRESSED_HOLDS_MS = 10 * MINUTE;

/** THE RULE of whose place is gone by, where two of the member's commanders can
 * be flying at once: it stays with this one, whoever else is seen. It is over
 * once they have not been seen for so long, nor anything of theirs pressed, and
 * another one has been seen since: that one is flying now. */
function stays(
  each: readonly Seen[],
  { fid, at, pressed }: Begun,
  nowMs: number,
): Seen | null {
  const one = each.find((seen) => seen.fid === fid);
  if (!one) return null;
  const since = Math.max(Date.parse(one.seen_at) || 0, at);
  const over =
    nowMs - since > (pressed ? PRESSED_HOLDS_MS : UNPRESSED_HOLDS_MS) &&
    each.some((other) => other !== one && Date.parse(other.seen_at) > since);
  return over ? null : one;
}

/** The one who was picked by name, while that holds. */
export const holds = (
  each: readonly Seen[],
  picked: Picked | null,
  /** When it was looked up where they are. */
  nowMs: number,
): Seen | null => picked && stays(each, { ...picked, pressed: true }, nowMs);

/** Whose place is gone by: the one who was picked, or whose this was begun for,
 * or else whoever was seen last. */
export const goneBy = (
  each: readonly Seen[],
  picked: Picked | null,
  begun: Begun | null,
  nowMs: number,
): Seen | null =>
  holds(each, picked, nowMs) ??
  (begun && stays(each, begun, nowMs)) ??
  each[0] ??
  null;

/** Seen no longer than a day ago: by then they may well be somewhere else, and
 * no journal has said so. */
export const isLately = (
  { seen_at }: Pick<Seen, 'seen_at'>,
  nowMs: number,
): boolean => nowMs - Date.parse(seen_at) <= 24 * 60 * MINUTE;

/** Heard of within the hour: only so long is it "now". */
export const isNow = (
  { seen_at }: Pick<Seen, 'seen_at'>,
  nowMs: number,
): boolean => nowMs - Date.parse(seen_at) <= 60 * MINUTE;

/** Another one of theirs who has been seen since something was found for this
 * one, and lately: that is said beside it, and nothing else moves. */
export const anotherOne = (
  each: readonly Seen[],
  own: Seen | null,
  foundAt: number,
  nowMs: number,
): Seen | null =>
  each.find(
    (one) =>
      one.fid !== own?.fid &&
      Date.parse(one.seen_at) > foundAt &&
      isNow(one, nowMs),
  ) ?? null;

/** "You are in Sol now", or "Test Commander One was in Sol 20 hours ago". */
export function whereNow(seen: Seen, nowMs: number): [string, string, string] {
  const { commander, system, seen_at } = seen;
  return isNow(seen, nowMs)
    ? [`${commander ? `${commander} is` : 'You are'} in`, system.name, 'now']
    : [
        `${commander ? `${commander} was` : 'You were'} in`,
        system.name,
        ago(seen_at, nowMs),
      ];
}

/** Of the system that was just named: "You were seen there 9 minutes ago". */
export const seenThere = (
  { commander, seen_at }: Seen,
  nowMs: number,
): string =>
  `${commander ? `${commander} was` : 'You were'} seen there ${ago(seen_at, nowMs)}`;
