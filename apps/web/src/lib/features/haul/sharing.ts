// Words and small sums for builds that members share with each other. Who can
// see what is decided by the site (edfinder_api/haul/sharing.py), never here.
import { ApiError } from '@ed-finder/api-client/core';
import type {
  HaulBringing,
  HaulBuild,
  HaulGood,
  HaulSharedBuild,
  HaulSharing,
  HaulStop,
  MyRoute,
} from '$lib/api/client';
import { isBringTo } from '$lib/features/route/my-route.svelte';
import { thisMinute } from '$lib/words/this-minute';
import { asOf, buildNames } from './haul';

/** Who a build of the member's is shared with, in a few words; null when with
 * nobody. */
export function sharedWithText(
  sharing: HaulSharing | null | undefined,
): string | null {
  if (!sharing) return null;
  if (sharing.everyone) return 'Shared with all members';
  if (sharing.names.length === 0) return null;
  return sharing.names.length === 1
    ? `Shared with ${sharing.names[0]}`
    : `Shared with ${sharing.names.length} members`;
}

/** "as of 14:02 today", and whose docking that was when it was not the
 * member's own. */
export function readText(
  build: Pick<HaulBuild, 'read_at' | 'read_by'>,
  now: Date = thisMinute(),
): string {
  const when = asOf(build.read_at, now);
  return build.read_by ? `${when}, by ${build.read_by}` : when;
}

/** Whether another member shares this build with the member. */
export function isSharedWithMe(build: HaulBuild): build is HaulSharedBuild {
  return 'owner_name' in build;
}

/** The market numbers of the shared builds the member has ticked. */
export function tickedIds(
  shared: readonly HaulSharedBuild[] | null | undefined,
): number[] {
  return (shared ?? [])
    .filter((build) => build.helping)
    .map((build) => build.market_id);
}

/** Whether there is anyone to tell what the member is bringing. */
export function canBring(build: HaulBuild): boolean {
  return isSharedWithMe(build) || sharedWithText(build.sharing) !== null;
}

/** What the member would be bringing to a build with these stops: each good
 * once, and no more than the site still needs. */
export function broughtBy(
  stops: readonly Pick<HaulStop, 'goods'>[],
  build: Pick<HaulBuild, 'needs'>,
): { symbol: string; tonnes: number }[] {
  const bought = new Map<string, number>();
  for (const { goods } of stops)
    for (const { symbol, tonnes } of goods)
      bought.set(symbol, (bought.get(symbol) ?? 0) + tonnes);
  return build.needs.goods.flatMap(({ symbol, left }) => {
    const tonnes = Math.min(bought.get(symbol) ?? 0, left);
    return tonnes > 0 ? [{ symbol, tonnes }] : [];
  });
}

/** Whether the others have been told of all of it already. */
export const isTold = (
  goods: readonly { symbol: string; tonnes: number }[],
  build: Pick<HaulBuild, 'bringing'>,
): boolean =>
  goods.every(({ symbol, tonnes }) =>
    build.bringing?.some(
      (one) => !one.who && one.symbol === symbol && one.tonnes >= tonnes,
    ),
  );

/** One line under a good: who is bringing how much of it, and to where when
 * the table is of more than one build. */
export interface OnTheWay extends HaulBringing {
  marketId: number;
  site: string | null;
  /** It is in the member's own list in EDMC, and nobody was told: there is
   * nothing to take back. */
  inEdmc?: boolean;
}

/** What the member's commanders have in EDMC to buy for these builds, or for a
 * carrier of theirs, as lines under the goods: no more of a good than is still
 * to buy. Nothing where the others have been told of it already, as that has a
 * line. */
export function fetchedIn(
  lists: readonly MyRoute[],
  {
    goods,
    markets,
    nameOf,
    told,
  }: {
    goods: readonly Pick<HaulGood, 'symbol' | 'to_buy'>[];
    /** The builds that are looked at, and the member's carriers. */
    markets: readonly number[];
    nameOf: (fid: string | null | undefined) => string | null;
    told: ReadonlyMap<string, readonly OnTheWay[]>;
  },
): Map<string, OnTheWay[]> {
  const mine = lists.filter(
    ({ kind, stops, done }) =>
      kind === 'buying' &&
      done < stops.length &&
      stops.some(
        (stop) =>
          isBringTo(stop) && markets.includes(stop.market_id ?? Number.NaN),
      ),
  );
  const found = new Map<string, OnTheWay[]>();
  for (const { symbol, to_buy } of goods) {
    if (told.get(symbol)?.some((line) => !line.who)) continue;
    let left = to_buy;
    const lines = mine.flatMap(({ commander, stops }): OnTheWay[] => {
      const bought = stops
        .flatMap((stop) => stop.goods ?? [])
        .filter((good) => good.symbol === symbol)
        .reduce((total, good) => total + good.tonnes, 0);
      const tonnes = Math.min(bought, left);
      left -= tonnes;
      return tonnes > 0
        ? [
            {
              symbol,
              tonnes,
              who: nameOf(commander),
              until: '',
              marketId: 0,
              site: null,
              inEdmc: true,
            },
          ]
        : [];
    });
    if (lines.length) found.set(symbol, lines);
  }
  return found;
}

/** The lines of both, under each good. */
export const bothOf = (
  told: Map<string, OnTheWay[]>,
  fetched: Map<string, OnTheWay[]>,
): Map<string, OnTheWay[]> =>
  fetched.size === 0
    ? told
    : new Map(
        [...new Set([...told.keys(), ...fetched.keys()])].map((symbol) => [
          symbol,
          [...(told.get(symbol) ?? []), ...(fetched.get(symbol) ?? [])],
        ]),
      );

/** What is being brought to these builds, by the good's symbol. */
export function onTheWay(
  builds: readonly HaulBuild[],
  nameSites: boolean,
): Map<string, OnTheWay[]> {
  const found = new Map<string, OnTheWay[]>();
  for (const build of builds) {
    for (const one of build.bringing ?? []) {
      const line = {
        ...one,
        marketId: build.market_id,
        site: nameSites ? buildNames(build).site : null,
      };
      found.set(one.symbol, [...(found.get(one.symbol) ?? []), line]);
    }
  }
  return found;
}

/** The tonnes somebody typed: a whole number above nothing, or null. */
export function typedTonnes(text: string): number | null {
  const plain = text.replace(/[,\s]/g, '');
  if (!/^[0-9]{1,6}$/.test(plain)) return null;
  return Number(plain) || null;
}

/** What went wrong, as the site says it. */
export function problemText(cause: unknown): string {
  if (cause instanceof ApiError) {
    const detail =
      cause.body && typeof cause.body === 'object' && 'detail' in cause.body
        ? (cause.body as { detail: unknown }).detail
        : null;
    if (typeof detail === 'string') return detail;
    if (cause.status === 429) return 'That was too often. Try again later.';
    return 'The site could not be reached. Try again in a minute.';
  }
  return cause instanceof Error ? cause.message : String(cause);
}
