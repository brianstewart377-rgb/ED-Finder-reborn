// "Fill a carrier": which whole sites one load of a carrier could finish. The
// Haul page asks it for the sites a member is counting in one system, one
// carrier at a time, and shows the answer in a panel. Nothing here is stored:
// every figure comes from the Haul answer the page already has.
import type { HaulBuild, HaulCarrier } from '$lib/api/client';
import { carrierLabel, onCarrier, tonnes } from './haul';

/** One site to fill: what it still needs, good by good, in tonnes. */
export interface FitSite {
  id: number;
  needs: Readonly<Record<string, number>>;
}

/** One good to put on the carrier. */
export interface FitLine {
  symbol: string;
  /** Tonnes to put on: what the sites in the load need of it, less what is
   * already aboard. */
  tonnes: number;
  /** Tonnes the sites in the load need of it, together. */
  needed: number;
  /** Tonnes of it already aboard. */
  aboard: number;
}

/** What the answer says about one site: `in` the load; `alone` (it would fit
 * by itself, but not with the sites chosen); or `too-big` (more than the room,
 * even by itself). */
export type FitState = 'in' | 'alone' | 'too-big';

export interface FitSiteResult {
  id: number;
  /** Tonnes the site still needs in all. */
  leftT: number;
  /** Tonnes this site alone would add to the carrier, once what is already
   * aboard is taken off. */
  loadT: number;
  state: FitState;
}

export interface CarrierFit {
  /** One line for each site given, in the order given. */
  sites: FitSiteResult[];
  /** What to put on the carrier for the sites in the load, most first. */
  load: FitLine[];
  /** The tonnes in `load`. */
  loadT: number;
  /** The room the carrier has. */
  roomT: number;
  /** What is left of the room once the load is on. */
  spareT: number;
  /** False when the search was stopped before it had looked at every way to
   * choose: the load is then the best found, not proved the best. */
  exact: boolean;
}

/** The most steps the search takes. A member has a dozen or two sites in a
 * system and the search finishes in a few hundred steps; this only keeps a
 * freak case from holding the page up. */
export const FIT_SEARCH_LIMIT = 500_000;

/** Which whole sites one load of a carrier could finish.
 *
 * A load finishes a site when every good the site still needs is on the
 * carrier. What is already aboard counts once, however many sites want it, so
 * the tonnes to put on for a set of sites are, for each good, what they need
 * together less what is aboard (never below nothing), added up; and that must
 * fit in `roomT`. Of the sets that fit, the answer is the one with the most
 * sites, then the least to put on, then the one whose sites come first in the
 * list.
 *
 * The search tries sites from the smallest load up and drops a branch as soon
 * as the room is spent, or as soon as it cannot catch up with the best set so
 * far. A site never adds less to a load that already holds others than it
 * would alone (what is aboard is shared out, never made), so the sum of each
 * site's own load is a floor for the whole. */
export function fitCarrier(
  sites: readonly FitSite[],
  stock: Readonly<Record<string, number>>,
  roomT: number,
  limit: number = FIT_SEARCH_LIMIT,
): CarrierFit {
  const room = Math.max(0, Math.floor(roomT));
  const symbols = [
    ...new Set(sites.flatMap((site) => Object.keys(site.needs))),
  ].sort();
  const slot = new Map(symbols.map((symbol, index) => [symbol, index]));
  const aboard = symbols.map((symbol) =>
    Object.hasOwn(stock, symbol) ? Math.max(0, Math.floor(stock[symbol])) : 0,
  );
  const lines = sites.map((site) =>
    Object.entries(site.needs)
      .filter(([, tonnes]) => tonnes > 0)
      .map(([symbol, tonnes]): [number, number] => [
        slot.get(symbol)!,
        Math.floor(tonnes),
      ]),
  );
  const leftT = lines.map((line) =>
    line.reduce((sum, [, tonnes]) => sum + tonnes, 0),
  );
  const alone = lines.map((line) =>
    line.reduce(
      (sum, [good, tonnes]) => sum + Math.max(0, tonnes - aboard[good]),
      0,
    ),
  );
  // Smallest load first; the list's order among equals.
  const order = sites
    .map((_, index) => index)
    .sort((a, b) => alone[a] - alone[b] || a - b);
  // prefix[k]: the least the k smallest sites together could add.
  const prefix = [0];
  for (const index of order)
    prefix.push(prefix[prefix.length - 1] + alone[index]);

  const totals = symbols.map(() => 0);
  /** Adds a site to the totals; returns the tonnes it adds to the load. */
  function add(line: readonly [number, number][]): number {
    let more = 0;
    for (const [good, tonnes] of line) {
      const before = Math.max(0, totals[good] - aboard[good]);
      totals[good] += tonnes;
      more += Math.max(0, totals[good] - aboard[good]) - before;
    }
    return more;
  }
  function take(line: readonly [number, number][]): void {
    for (const [good, tonnes] of line) totals[good] -= tonnes;
  }

  let best: number[] = [];
  let bestLoad = 0;
  let steps = 0;
  let exact = true;
  const picked: number[] = [];

  function earlier(a: readonly number[], b: readonly number[]): boolean {
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] < b[i];
    return false;
  }
  function consider(load: number): void {
    const now = [...picked].sort((a, b) => a - b);
    if (
      now.length > best.length ||
      (now.length === best.length &&
        (load < bestLoad || (load === bestLoad && earlier(now, best))))
    ) {
      best = now;
      bestLoad = load;
    }
  }
  /** The most sites that could still join, whatever they share: the smallest
   * loads from `position` on, while together they fit in `left`. */
  function mostMore(position: number, left: number): number {
    let more = 0;
    while (
      position + more < order.length &&
      prefix[position + more + 1] - prefix[position] <= left
    )
      more += 1;
    return more;
  }

  function walk(position: number, load: number): void {
    if (!exact) return;
    steps += 1;
    if (steps > limit) {
      exact = false;
      return;
    }
    if (position === order.length) {
      consider(load);
      return;
    }
    if (picked.length + mostMore(position, room - load) < best.length) return;
    const index = order[position];
    const more = add(lines[index]);
    if (load + more <= room) {
      picked.push(index);
      walk(position + 1, load + more);
      picked.pop();
    }
    take(lines[index]);
    walk(position + 1, load);
  }
  walk(0, 0);

  const inLoad = new Set(best);
  totals.fill(0);
  for (const index of best) add(lines[index]);
  const load = symbols
    .map((symbol, good): FitLine => ({
      symbol,
      tonnes: Math.max(0, totals[good] - aboard[good]),
      needed: totals[good],
      aboard: aboard[good],
    }))
    .filter((line) => line.tonnes > 0)
    .sort((a, b) => b.tonnes - a.tonnes || (a.symbol < b.symbol ? -1 : 1));
  return {
    sites: sites.map((site, index): FitSiteResult => ({
      id: site.id,
      leftT: leftT[index],
      loadT: alone[index],
      state: inLoad.has(index)
        ? 'in'
        : alone[index] <= room
          ? 'alone'
          : 'too-big',
    })),
    load,
    loadT: bestLoad,
    roomT: room,
    spareT: room - bestLoad,
    exact,
  };
}

/** What is on a carrier in all, as far as the site knows: more than Haul
 * counts where only some of the goods were typed. */
export function aboardAll(carrier: HaulCarrier): number {
  return Math.max(carrier.counted_t, carrier.aboard_t ?? 0);
}

/** The room a carrier has left, in tonnes: what it can hold less what is
 * aboard. Null while the site does not know what it can hold. */
export function carrierRoom(carrier: HaulCarrier): number | null {
  if (carrier.capacity_t === null || carrier.capacity_t === undefined)
    return null;
  return Math.max(0, carrier.capacity_t - aboardAll(carrier));
}

/** Whose each carrier is and the room it has, for the one heading that stands
 * for all of them when the table has no room for a column each. */
export function carrierHeading(carrier: HaulCarrier, index: number): string {
  const room = carrierRoom(carrier);
  const callsign =
    carrier.commander_name && carrier.callsign ? ` (${carrier.callsign})` : '';
  return `${carrierLabel(carrier, index)}${callsign}${room === null ? '' : `: ${tonnes(room)} free`}`;
}

/** Whether a build still needs something delivered: one with nothing left is
 * finished, and there is nothing to fill. */
export function isUnfinished(build: HaulBuild): boolean {
  return build.needs.goods.some((good) => good.left > 0);
}

/** The builds as sites to fill: each good a build still needs, in tonnes. A
 * good with nothing left is not listed. */
export function fitSites(builds: readonly HaulBuild[]): FitSite[] {
  return builds.map((build) => ({
    id: build.market_id,
    needs: Object.fromEntries(
      build.needs.goods
        .filter((good) => good.left > 0)
        .map((good) => [good.symbol, good.left]),
    ),
  }));
}

/** How much of each good the builds need one carrier holds. A carrier holds a
 * good once, however many builds want it, and every build that wants it lists
 * that same figure, so the most any of them says is the figure (a build that
 * does not list it must not wipe out one that does). */
export function carrierStock(
  builds: readonly HaulBuild[],
  carrier: HaulCarrier,
): Record<string, number> {
  const stock = new Map<string, number>();
  for (const build of builds)
    for (const good of build.needs.goods)
      stock.set(
        good.symbol,
        Math.max(stock.get(good.symbol) ?? 0, onCarrier(good, carrier)),
      );
  return Object.fromEntries(stock);
}
