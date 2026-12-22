// "I want it to sell": the ways Plan's engine found (POST /api/v1/plan/sell),
// in words. Every figure is the engine's; nothing here works anything out.
import type {
  PlanFacilityV1,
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

const REASONS: Readonly<
  Record<NonNullable<PlanSellV1['cannot_here']>, string>
> = {
  only_on_ground: 'Only ports on the ground sell it.',
  only_in_orbit: 'Only ports in orbit sell it.',
  passes_its_goods_on:
    'Builds here add to the bigger port at this body, not to this one.',
  not_placed: 'Give this port a body first.',
  no_room: 'On this body: no free slot for a build that would help.',
  not_enough_room: 'On this body: not enough free slots.',
};

/** Why there is no way, here and on other bodies: a line each. */
export function cannotWords(answer: PlanSellV1): string[] {
  const lines: string[] = [];
  if (answer.cannot_here) lines.push(REASONS[answer.cannot_here]);
  if (answer.cannot_elsewhere)
    lines.push('On other bodies: not enough free slots.');
  return lines;
}

/** "2 × Refinery hub at 4 a, 1 × Refinery hub at 5". */
export function buildsWords(
  way: PlanSellWayV1,
  facilities: readonly PlanFacilityV1[],
  bodyName: (ref: string) => string,
): string {
  const counts = new Map<string, number>();
  for (const build of way.builds) {
    const facility = facilities.find((item) => item.id === build.facility_id);
    const name = facility
      ? facilityName(facility, facilities)
      : build.facility_id;
    const line =
      way.where === 'here' ? name : `${name} at ${bodyName(build.body_ref)}`;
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

export interface ChangeLine {
  /** Null for the port asked about. */
  port: string | null;
  words: string;
  /** Something is lost. */
  care: boolean;
}

/** What else comes and goes: here first, then at each other port that loses
 * something, then how many others gain. */
export function changeLines(
  way: PlanSellWayV1,
  siteId: string,
  good: string,
  table: GoodsTable,
  portName: (siteId: string) => string,
): ChangeLine[] {
  const names = new Map(table.goods.map((item) => [item.symbol, item.name]));
  const lines: ChangeLine[] = [];
  let gaining = 0;
  for (const port of [
    ...way.ports.filter((item) => item.site_id === siteId),
    ...way.ports.filter((item) => item.site_id !== siteId),
  ]) {
    const here = port.site_id === siteId;
    const more = port.gains.filter((symbol) => !here || symbol !== good).length;
    if (here && more)
      lines.push({
        port: null,
        words: `${more} more ${more === 1 ? 'good' : 'goods'} come with it.`,
        care: false,
      });
    if (!here && more && !port.losses.length) gaining += 1;
    if (port.losses.length)
      lines.push({
        port: here ? null : portName(port.site_id),
        words: `No longer sure: ${listed(port.losses.map((symbol) => names.get(symbol) ?? symbol))}.`,
        care: true,
      });
  }
  if (gaining)
    lines.push({
      port: null,
      words: `${gaining} other ${gaining === 1 ? 'port sells' : 'ports sell'} more goods too.`,
      care: false,
    });
  return lines;
}

/** Why Plan would block it, or what it does not know. */
export function reasonWords(way: PlanSellWayV1): string[] {
  return way.reasons.map((reason) => previewReasonLabel(reason));
}

/** For Undo: "2 builds added, to sell Steel". */
export function addedWords(way: PlanSellWayV1, good: string): string {
  return `${way.builds.length === 1 ? '1 build' : `${way.builds.length} builds`} added, to sell ${good}`;
}
