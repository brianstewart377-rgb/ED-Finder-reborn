// What the front page's large card is about: the build in hand, or the flight of
// the commander who is gone by (last-seen.ts says which of two that is). It goes by
// what they did last, by the site's own dates: a planet mapped or sampled, or a
// docking at a building site. When a carrier was read says nothing of what they do:
// the site reads it at every start of the game and before each of its jumps.
import type { HaulAnswer, HaulBuild, MyRoute } from '$lib/api/client';
import type { Seen } from '$lib/features/last-seen/last-seen';

export type Lead = 'build' | 'flight';

const MINUTE = 60_000;
/** What was done so long ago at most is what they are doing now. */
const OF_NOW_MS = 180 * MINUTE;
/** The card goes over to the other thing only once that is so much newer: one
 * planet mapped between two loads is not "exploring". */
const SURELY_MS = 15 * MINUTE;
/** With nobody in the game, a build read so shortly before they were last seen
 * is what they did last. */
const JUST_BEFORE_MS = 60 * MINUTE;
/** Longer ago than this the last flight is no news. */
const LONG_AGO_MS = 14 * 1440 * MINUTE;

const time = (at: string | null | undefined): number =>
  Date.parse(at ?? '') || 0;

export const isOfNow = (at: string | number, now: Date): boolean =>
  now.valueOf() - (typeof at === 'number' ? at : time(at)) <= OF_NOW_MS;

/** What they have in EDMC, and are not through with. */
type List = Pick<MyRoute, 'kind' | 'stops' | 'done' | 'sent_at'>;
const isOpen = (list: List | null): list is List =>
  list !== null && list.done < list.stops.length;
/** To shop for a build, or on the way to this one: "Load there, then bring it"
 * is a trip. */
const isForABuild = (list: List, build: HaulBuild): boolean =>
  list.kind === 'buying' ||
  list.stops
    .slice(list.done)
    .some((stop) => stop.system_id64 === build.system_id64);

/** When this one was last at a building site. A build of their other commander
 * counts too, unless that one is in the game: then it is that one who was there. */
export function hauledAt(
  haul: Pick<HaulAnswer, 'builds'> | undefined,
  who: Seen,
  each: readonly Seen[],
): number {
  const isAnothers = (fid: string | null | undefined): boolean =>
    Boolean(fid && who.fid && fid !== who.fid) &&
    each.some((one) => one.fid === fid && one.plays?.now);
  return Math.max(
    0,
    ...(haul?.builds ?? [])
      .filter((build) => !build.read_by && !isAnothers(build.journal_fid))
      .map((build) => time(build.read_at)),
  );
}

export function leadOf({
  build,
  who,
  each,
  haul,
  list,
  was,
  now,
}: {
  build: HaulBuild | null;
  /** Whose place is gone by. */
  who: Seen | null;
  each: readonly Seen[];
  haul: Pick<HaulAnswer, 'builds'> | undefined;
  list: List | null;
  /** What the card has been about since the page was opened. */
  was: Lead | null;
  now: Date;
}): Lead | null {
  const elseBuild = build ? 'build' : null;
  if (!who) return elseBuild;
  const hauled = hauledAt(haul, who, each);
  if (!who.plays?.now) {
    if (who.plays === null) return elseBuild;
    const seen = time(who.seen_at);
    if (now.valueOf() - seen > LONG_AGO_MS) return elseBuild;
    return build && hauled >= seen - JUST_BEFORE_MS ? 'build' : 'flight';
  }
  if (!build) return 'flight';
  const forABuild = isOpen(list) && isForABuild(list, build);
  const { explored } = who;
  // Shopping has no other date than when its list was sent.
  if (
    forABuild &&
    isOfNow(list.sent_at, now) &&
    explored - time(list.sent_at) < SURELY_MS
  )
    return 'build';
  if (isOfNow(explored, now) || isOfNow(hauled, now)) {
    if (was && Math.abs(explored - hauled) < SURELY_MS) return was;
    return explored > hauled ? 'flight' : 'build';
  }
  if (isOpen(list)) return forABuild ? 'build' : 'flight';
  return build.journal_fid && who.fid && build.journal_fid !== who.fid
    ? 'flight'
    : 'build';
}
