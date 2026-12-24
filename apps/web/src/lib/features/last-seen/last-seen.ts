// Where the member was last seen, in words, and whose place it is where they
// have two commanders. The places come from the site
// (apps/api/src/edfinder_api/routers/exobiology.py, last-seen).
import type { ExobiologyLastSeen, ExobiologyWhereSeen } from '$lib/api/client';
import { ago } from '$lib/features/haul/carrier-link';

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

/** Whose place is gone by: the commander who is picked for the whole site, or
 * else the one seen last. */
export const chosenOf = (each: readonly Seen[], kept: string): Seen | null =>
  each.find((one) => one.fid !== null && one.fid === kept) ?? each[0] ?? null;

/** All of them, the one whose place is gone by first. */
export function chosenFirst(each: readonly Seen[], kept: string): Seen[] {
  const chosen = chosenOf(each, kept);
  return each.toSorted(
    (one, other) => Number(other === chosen) - Number(one === chosen),
  );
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
