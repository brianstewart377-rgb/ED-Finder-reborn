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
 * list. `always` is a site, by its id, that the page's top has said one load
 * finishes: where it fits at all, only the sets that hold it are looked at.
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
  always: number | null = null,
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
  const wanted = sites.findIndex((site) => site.id === always);
  const held = wanted >= 0 && alone[wanted] <= room;
  const order = sites
    .map((_, index) => index)
    .filter((index) => !held || index !== wanted)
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
  if (held) {
    picked.push(wanted);
    // The best so far, should the search be stopped early.
    consider(add(lines[wanted]));
  }
  walk(0, held ? alone[wanted] : 0);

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

/** A load being put together, good by good, with what is aboard counted once. */
function loadOf(
  sites: readonly FitSite[],
  stock: Readonly<Record<string, number>>,
) {
  const held = (symbol: string): number =>
    Object.hasOwn(stock, symbol) ? Math.max(0, Math.floor(stock[symbol])) : 0;
  const needed = new Map<string, number>();
  const toLoad = (symbol: string, more = 0): number =>
    Math.max(0, (needed.get(symbol) ?? 0) + more - held(symbol));
  const wants = (site: FitSite): [string, number][] =>
    Object.entries(site.needs)
      .filter(([, amount]) => amount > 0)
      .map(([symbol, amount]) => [symbol, Math.floor(amount)]);
  const put = (site: FitSite): void => {
    for (const [symbol, amount] of wants(site))
      needed.set(symbol, (needed.get(symbol) ?? 0) + amount);
  };
  sites.forEach(put);
  return {
    put,
    /** Tonnes a site adds on top of what is in the load by now. */
    adds: (site: FitSite): number =>
      wants(site).reduce(
        (sum, [symbol, amount]) =>
          sum + toLoad(symbol, amount) - toLoad(symbol),
        0,
      ),
    /** What to put on, most first. */
    lines: (): FitLine[] =>
      [...needed.keys()]
        .map((symbol): FitLine => ({
          symbol,
          tonnes: toLoad(symbol),
          needed: needed.get(symbol)!,
          aboard: held(symbol),
        }))
        .filter((line) => line.tonnes > 0)
        .sort((a, b) => b.tonnes - a.tonnes || (a.symbol < b.symbol ? -1 : 1)),
  };
}

/** The load with the ticked builds of the member's plan that are only planned.
 * The real sites come first: a planned build never takes the place of one that
 * is being built. Then each planned one, in the order given, which is the
 * plan's, goes on where it fits whole on top. None does while there are real
 * sites and the load finishes none of them. */
export function withPlannedOn(
  fit: CarrierFit,
  real: readonly FitSite[],
  planned: readonly FitSite[],
  stock: Readonly<Record<string, number>>,
): CarrierFit {
  if (planned.length === 0) return fit;
  const on = new Set(
    fit.sites.filter((site) => site.state === 'in').map((site) => site.id),
  );
  const open = real.length === 0 || on.size > 0;
  const load = loadOf(
    real.filter((site) => on.has(site.id)),
    stock,
  );
  let loadT = fit.loadT;
  const sites = planned.map((site): FitSiteResult => {
    const alone = loadOf([], stock).adds(site);
    const more = load.adds(site);
    const fits = open && loadT + more <= fit.roomT;
    if (fits) {
      load.put(site);
      loadT += more;
    }
    return {
      id: site.id,
      leftT: loadOf([], {}).adds(site),
      loadT: alone,
      state: fits ? 'in' : alone <= fit.roomT ? 'alone' : 'too-big',
    };
  });
  return {
    ...fit,
    sites: [...fit.sites, ...sites],
    load: load.lines(),
    loadT,
    spareT: fit.roomT - loadT,
  };
}

/** A planned build that could go on top of a load, and the tonnes it adds. */
export interface NextOn {
  id: number;
  addsT: number;
}

/** The plan's next builds that fit whole in the room a load leaves, each on top
 * of the ones before it, in the plan's order and at most `most` of them. The
 * first that does not fit ends it, and a smaller one after it is not offered:
 * the plan's order is the order to build in, and goods for a later build would
 * lie aboard until the ones before it stand. Where it is the very next one, it
 * is in `short`. */
export function nextOn(
  loaded: readonly FitSite[],
  steps: readonly FitSite[],
  stock: Readonly<Record<string, number>>,
  spareT: number,
  most = 2,
): { fits: NextOn[]; short: NextOn | null } {
  const load = loadOf(loaded, stock);
  const fits: NextOn[] = [];
  let room = spareT;
  for (const step of steps.slice(0, most)) {
    const next = { id: step.id, addsT: load.adds(step) };
    if (next.addsT > room)
      return { fits, short: fits.length === 0 ? next : null };
    fits.push(next);
    load.put(step);
    room -= next.addsT;
  }
  return { fits, short: null };
}

/** What of a site that was left out goes into the room the load leaves. */
export interface RestSite {
  id: number;
  /** Tonnes of its goods put on. */
  tonnes: number;
  /** Tonnes it would take to finish it too. */
  ofT: number;
}

/** The load with the room that was left filled up. */
export interface FitRest {
  /** One for each left-out site that gets something, in the order given. */
  sites: RestSite[];
  /** Everything to put on now, the whole sites' goods and the rest's, most
   * first. */
  load: FitLine[];
  /** The tonnes in `load`. */
  loadT: number;
  /** The tonnes of it that are for the left-out sites. */
  restT: number;
  spareT: number;
}

/** "Fill the rest": goods of the sites that were left out, for the room the
 * load leaves. The sites are taken in the order given, which is the page's, and
 * of each its goods with the most to put on first, until the room is spent; the
 * last good is cut to what fits. What is aboard counts once here too: a good
 * the carriers hold enough of adds nothing. Null where nothing more goes on. */
export function fillRest(
  fit: CarrierFit,
  sites: readonly FitSite[],
  stock: Readonly<Record<string, number>>,
): FitRest | null {
  const held = (symbol: string): number =>
    Object.hasOwn(stock, symbol) ? Math.max(0, Math.floor(stock[symbol])) : 0;
  const state = new Map(fit.sites.map((site) => [site.id, site.state]));
  /** What the sites taken so far need of each good. */
  const needed = new Map<string, number>();
  for (const site of sites)
    if (state.get(site.id) === 'in')
      for (const [symbol, amount] of Object.entries(site.needs))
        if (amount > 0)
          needed.set(symbol, (needed.get(symbol) ?? 0) + Math.floor(amount));
  const toLoad = (symbol: string): number =>
    Math.max(0, (needed.get(symbol) ?? 0) - held(symbol));

  let room = fit.spareT;
  const rest: RestSite[] = [];
  for (const site of sites) {
    if (room <= 0) break;
    if (state.get(site.id) === 'in' || !state.has(site.id)) continue;
    // What each good of it would add, on top of what is in the load by now.
    const adds = Object.entries(site.needs)
      .filter(([, amount]) => amount > 0)
      .map(([symbol, amount]) => {
        const before = toLoad(symbol);
        const all = (needed.get(symbol) ?? 0) + Math.floor(amount);
        const more = Math.max(0, all - held(symbol)) - before;
        // Aboard already: it is this site's now, and not the next one's too.
        if (more === 0) needed.set(symbol, all);
        return { symbol, adds: more };
      })
      .filter((one) => one.adds > 0)
      .sort((a, b) => b.adds - a.adds || (a.symbol < b.symbol ? -1 : 1));
    let taken = 0;
    for (const one of adds) {
      const put = Math.min(one.adds, room);
      if (put <= 0) break;
      // So much more of it is to load: what is aboard is used up first.
      needed.set(one.symbol, held(one.symbol) + toLoad(one.symbol) + put);
      taken += put;
      room -= put;
    }
    if (taken > 0)
      rest.push({
        id: site.id,
        tonnes: taken,
        ofT: adds.reduce((total, one) => total + one.adds, 0),
      });
  }
  const restT = rest.reduce((total, one) => total + one.tonnes, 0);
  if (restT === 0) return null;
  const load = [...needed.keys()]
    .map((symbol): FitLine => ({
      symbol,
      tonnes: toLoad(symbol),
      needed: needed.get(symbol)!,
      aboard: held(symbol),
    }))
    .filter((line) => line.tonnes > 0)
    .sort((a, b) => b.tonnes - a.tonnes || (a.symbol < b.symbol ? -1 : 1));
  return {
    sites: rest,
    load,
    loadT: fit.loadT + restT,
    restT,
    spareT: fit.spareT - restT,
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

/** The same of several carriers together. */
export function stockOn(
  builds: readonly HaulBuild[],
  carriers: readonly HaulCarrier[],
): Record<string, number> {
  const sum: Record<string, number> = {};
  for (const one of carriers)
    for (const [symbol, count] of Object.entries(carrierStock(builds, one)))
      sum[symbol] = (sum[symbol] ?? 0) + count;
  return sum;
}
