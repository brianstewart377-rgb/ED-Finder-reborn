// Whether a commander is still at the list they have in EDMC. Stops to buy at can
// be left for days with something still to buy: once they go exploring, the list no
// longer says what they do. One rule for the front page's large card and for Haul's
// main key, and as near to EDMC's own (route.py, _explores) as the site can know:
//
// - EDMC lets go at the first planet that is scanned or mapped. Here it takes a
//   quarter of an hour after the list was sent: one planet between two loads is not
//   exploring.
// - In EDMC the list leads again after a docking at one of its stops, or Next or
//   Back. The site keeps no date of those, only of when the list was sent.
// - Both forget that they explored: EDMC when it is restarted, the site after twelve
//   hours (EXPLORED_LATELY in targets.py). Then the list leads again.
//
// A trip leads in EDMC whatever they explore on it. The front page asks this of one
// that brings goods to a build, which is as good as shopping.
import type { MyRoute } from '$lib/api/client';
import type { Seen } from '$lib/features/last-seen/last-seen';
import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
import type { MyRouteState } from './my-route.svelte';

/** Another thing is what they do only once it is so much newer. */
export const SURELY_MS = 15 * 60_000;

export type SentList = Pick<MyRoute, 'kind' | 'stops' | 'done' | 'sent_at'>;

/** They are not through with it. */
export const isOpen = (list: SentList | null): list is SentList =>
  list !== null && list.done < list.stops.length;

/** THE RULE. `explored`: when they last did, in milliseconds. */
export const isAtIt = (
  list: SentList | null,
  explored: number,
): list is SentList =>
  isOpen(list) && explored - (Date.parse(list.sent_at) || 0) < SURELY_MS;

/** The list of the one whose place is gone by. */
export const listOf = (
  route: Pick<MyRouteState, 'before' | 'theirs'>,
  who: Pick<Seen, 'fid'> | null,
) => route.before(route.theirs(who?.fid));

/** Whether anybody flies from shop to shop: the one who is gone by, or another of
 *  theirs who is in the game now. */
export const isShopping = (
  route: Pick<MyRouteState, 'before' | 'theirs'>,
  who: Pick<Seen, 'fid' | 'explored'> | null,
  each: readonly Pick<Seen, 'fid' | 'explored' | 'plays'>[],
): boolean =>
  [who, ...each.filter((one) => one.plays?.now)].some((one) => {
    const list = listOf(route, one);
    return list?.kind === 'buying' && isAtIt(list, one?.explored ?? 0);
  });

/** The same, of what is known of where they are: one who plays counts whether a
 * system of theirs is known or not. */
export const shopsNow = (
  route: Pick<MyRouteState, 'before' | 'theirs'>,
  where: Pick<LastSeen, 'chosen' | 'noPlace' | 'each' | 'without'>,
): boolean =>
  isShopping(route, where.chosen ?? where.noPlace, [
    ...where.each,
    ...where.without,
  ]);
