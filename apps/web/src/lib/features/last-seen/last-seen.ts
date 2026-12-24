// Where the member was last seen, in words, and whose place it is where they
// have two commanders. The places come from the site
// (apps/api/src/edfinder_api/routers/exobiology.py, last-seen).
import type { ExobiologyLastSeen, ExobiologyWhereSeen } from '$lib/api/client';
import { ago } from '$lib/features/haul/carrier-link';
import type { Picked } from './whose-place';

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

/** So long a pick stands by itself. */
const PICK_HOLDS_MS = 60 * 60_000;

/** The one who was picked. Null once they have not been seen for an hour, nor
 * been pressed, and another one has been seen since: that one is flying now. */
export function holds(
  each: readonly Seen[],
  picked: Picked | null,
  /** When it was looked up where they are. */
  nowMs: number,
): Seen | null {
  const one = each.find(({ fid }) => fid !== null && fid === picked?.fid);
  if (!one || !picked) return null;
  const since = Math.max(Date.parse(one.seen_at) || 0, picked.at);
  const over =
    nowMs - since > PICK_HOLDS_MS &&
    each.some((other) => other !== one && Date.parse(other.seen_at) > since);
  return over ? null : one;
}

/** Seen no longer than a day ago: by then they may well be somewhere else, and
 * no journal has said so. */
export const isLately = (
  { seen_at }: Pick<Seen, 'seen_at'>,
  nowMs: number,
): boolean => nowMs - Date.parse(seen_at) <= 86_400_000;

/** "You are in Sol now", or "Test Commander One was in Sol 3 days ago". */
export function whereNow(seen: Seen, nowMs: number): [string, string, string] {
  const { commander, system, seen_at } = seen;
  return isLately(seen, nowMs)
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
