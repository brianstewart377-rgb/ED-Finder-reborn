// "I want it to sell": the ways Plan's engine found (POST /api/v1/plan/sell),
// in words. Every figure is the engine's; nothing here works anything out.
import type {
  PlanFacilityV1,
  PlanPortGoodsV1,
  PlanSellV1,
  PlanSellWayV1,
} from '$lib/api/client';
import { economyPercent, economyWords } from './economy-presentation';
import { facilityName } from './facility-names';
import { listed, type GoodsTable } from './goods';
import { ordinal, previewReasonLabel } from './presentation';

/** How the card asks, and takes a way. */
export interface WantToSell {
  /** The plan as it is now: an answer is for one plan only. */
  planKey: string;
  ask: (
    siteId: string,
    good: string,
    signal: AbortSignal,
  ) => Promise<PlanSellV1>;
  /** Adds a way's builds to the end of the plan, as one change. False when
   * the plan did not take them. */
  add: (way: PlanSellWayV1, label: string) => boolean;
  /** Whether a body's ground slots are only Plan's guess. */
  isGuess: (bodyRef: string) => boolean;
}

export const WHERE_WORDS: Readonly<Record<PlanSellWayV1['where'], string>> = {
  here: 'On this body',
  elsewhere: 'On other bodies',
};

/** A base in a star's belt counts at the star (cpe/economy.py `place_of`):
 * its own builds go there, as nothing else is built in a belt. */
const AT_STAR = 'At its star';

/** Over a way: where its builds go. */
export const whereWords = (
  where: PlanSellWayV1['where'],
  atStar = false,
): string => (atStar && where === 'here' ? AT_STAR : WHERE_WORDS[where]);

/** How many builds one way may take: cpe/sell.py tries no more (MOST_HERE and
 * MOST_ELSEWHERE). */
export const MOST_TRIED: Readonly<Record<PlanSellWayV1['where'], number>> = {
  here: 6,
  elsewhere: 8,
};

const reasons = (
  atStar: boolean,
): Readonly<Record<NonNullable<PlanSellV1['cannot_here']>, string>> => {
  const here = atStar ? AT_STAR : WHERE_WORDS.here;
  return {
    only_on_ground: 'Only ports on the ground sell it.',
    only_in_orbit: 'Only ports in orbit sell it.',
    passes_its_goods_on: atStar
      ? 'Builds at its star add to the bigger port there, not to this one.'
      : 'Builds here add to the bigger port at this body, not to this one.',
    not_placed: 'Give this port a body first.',
    no_room: `${here}: no free slot for a build that would help.`,
    not_enough_room: `${here}: not enough free slots.`,
    too_many_builds: `${here}: it would take more than ${MOST_TRIED.here} builds.`,
  };
};

/** Why there is no way, here and on other bodies: a line each. `atStar`: the
 * port is a base in a star's belt. */
export function cannotWords(answer: PlanSellV1, atStar = false): string[] {
  const lines: string[] = [];
  if (answer.cannot_here) lines.push(reasons(atStar)[answer.cannot_here]);
  if (answer.cannot_elsewhere === 'too_many_builds')
    lines.push(
      `On other bodies: it would take more than ${MOST_TRIED.elsewhere} builds.`,
    );
  else if (answer.cannot_elsewhere)
    lines.push('On other bodies: not enough free slots.');
  return lines;
}

/** Over those lines, where there is no way at all. */
export function noWayWords(answer: PlanSellV1): string {
  return [answer.cannot_here, answer.cannot_elsewhere].includes(
    'too_many_builds',
  )
    ? 'No way with a few builds.'
    : 'No way with the slots there are.';
}

/** "2 × Refinery hub at 4 a, 1 × Refinery hub at 5". On the port's own body
 * the body is not named; at the star of a base in its belt it is. */
export function buildsWords(
  way: PlanSellWayV1,
  facilities: readonly PlanFacilityV1[],
  bodyName: (ref: string) => string,
  atStar = false,
): string {
  const counts = new Map<string, number>();
  for (const build of way.builds) {
    const facility = facilities.find((item) => item.id === build.facility_id);
    const name = facility
      ? facilityName(facility, facilities)
      : build.facility_id;
    const line =
      way.where === 'here' && !atStar
        ? name
        : `${name} at ${bodyName(build.body_ref)}`;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts].map(([line, count]) => `${count} × ${line}`).join(', ');
}

/** "costs 1 T2, earns 1 T3", or nothing where it does neither. */
export function pointsWords(way: PlanSellWayV1): string {
  const points = (t2: number, t3: number) =>
    [t2 ? `${t2} T2` : '', t3 ? `${t3} T3` : ''].filter(Boolean).join(' and ');
  const cost = points(way.cost_t2, way.cost_t3);
  const earn = points(way.earn_t2, way.earn_t3);
  return [cost && `costs ${cost}`, earn && `earns ${earn}`]
    .filter(Boolean)
    .join(', ');
}

/** What moves among the port's economies: "Industrial becomes 2nd, at 80%.
 * Extraction becomes 3rd." */
export function movesWords(way: PlanSellWayV1): string {
  const place = (side: PlanSellWayV1['before'], name: string) =>
    side.findIndex((economy) => economy.name === name) + 1;
  const top = (side: PlanSellWayV1['before']) =>
    side.slice(0, 2).map((economy) => economy.name);
  const risen = top(way.after).filter(
    (name) => !top(way.before).includes(name),
  );
  const fallen = top(way.before).filter(
    (name) => !top(way.after).includes(name),
  );
  if (!risen.length) {
    const grown = way.after.find(
      (economy) =>
        economy.strength >
        (way.before.find((item) => item.name === economy.name)?.strength ?? 0),
    );
    return grown
      ? `${economyWords(grown.name)} goes to ${economyPercent(grown.strength)}. Nothing here uses this good up, so that is enough.`
      : '';
  }
  return [
    ...risen.map((name) => {
      const at = place(way.after, name);
      return `${economyWords(name)} becomes ${ordinal(at)}, at ${economyPercent(way.after[at - 1].strength)}.`;
    }),
    ...fallen.map(
      (name) =>
        `${economyWords(name)} becomes ${ordinal(place(way.after, name))}.`,
    ),
  ].join(' ');
}

export interface Changes {
  /** How many more goods this port then sells, besides the one asked for. */
  more: number;
  /** Goods this port sells now and then may not. */
  lost: string[];
  /** Goods no port of the plan would sell any more. */
  gone: string[];
  /** The other ports that change, a line each. */
  others: { port: string; words: string }[];
}

/** What else comes and goes: at this port, in the whole system, and at each
 * other port. ``ports``: what each port of the plan sells now. */
export function changes(
  way: PlanSellWayV1,
  siteId: string,
  good: string,
  table: GoodsTable,
  ports: readonly PlanPortGoodsV1[],
  portName: (siteId: string) => string,
): Changes {
  const names = new Map(table.goods.map((item) => [item.symbol, item.name]));
  const inWords = (symbols: readonly string[]) =>
    symbols.map((symbol) => names.get(symbol) ?? symbol);
  const here = way.ports.find((port) => port.site_id === siteId);
  const change = new Map(way.ports.map((port) => [port.site_id, port]));
  const lostAnywhere = new Set(way.ports.flatMap((port) => port.losses));
  const stillSold = (symbol: string) =>
    ports.some(
      (port) =>
        port.market &&
        port.sells.includes(symbol) &&
        !change.get(port.site_id)?.losses.includes(symbol),
    ) || way.ports.some((port) => port.gains.includes(symbol));
  return {
    more: (here?.gains ?? []).filter((symbol) => symbol !== good).length,
    lost: inWords(here?.losses ?? []),
    gone: inWords([...lostAnywhere].filter((symbol) => !stillSold(symbol))),
    others: way.ports
      .filter((port) => port.site_id !== siteId)
      .map((port) => ({
        port: portName(port.site_id),
        words: [
          port.gains.length ? `${port.gains.length} more` : '',
          port.losses.length
            ? `no longer sure of ${listed(inWords(port.losses))}`
            : '',
        ]
          .filter(Boolean)
          .join(', '),
      })),
  };
}

/** Why Plan would block it, or what it does not know. */
export function reasonWords(way: PlanSellWayV1): string[] {
  return way.reasons.map((reason) => previewReasonLabel(reason));
}

/** For Undo: "2 builds added, to sell Steel". */
export function addedWords(way: PlanSellWayV1, good: string): string {
  return `${way.builds.length === 1 ? '1 build' : `${way.builds.length} builds`} added, to sell ${good}`;
}
