/**
 * What a result of Find shows as figures: the gauge, the bars under it, and
 * the ones to look at first among those on the page. Every number is the
 * API's; here they are only set against each other.
 */
import { figure } from '$lib/words/figures';
import type {
  EconomyCardPick,
  EconomyFindContext,
  EconomySystem,
} from '$lib/api/client';
import { amount, bodiesMissing, economyLabel } from './economy-words';

/** "81+": where a body may have more slots than the rule can predict. */
const slotsText = (room: {
  ground_slots: number;
  ground_slots_at_limit: boolean;
}): string =>
  `${figure(room.ground_slots)}${room.ground_slots_at_limit ? '+' : ''}`;

/** What a gauge of the ground slots says under it. */
export const SLOTS = 'ground slots';

/** A gauge runs to 10, which is about as far as one body goes. */
const FULL = 10;

export interface Dial {
  readonly label: string;
  readonly text: string;
  readonly value: number;
  readonly max: number;
}

const first = (system: EconomySystem): EconomyCardPick | null =>
  system.card?.picks[0] ?? null;
const upToOf = (system: EconomySystem): number | null =>
  first(system)?.numbers[0]?.ground_part ?? null;
const slotsOf = (system: EconomySystem): number =>
  system.card?.room.ground_slots ?? 0;
const most = (values: readonly number[]): number => Math.max(0, ...values);

export interface PageFigures {
  /** The cards' gauges show the systems' ground slots and not a score. */
  readonly bySlots: boolean;
  /** Every result reaches this score: a gauge of it would tell nothing. */
  readonly level: string | null;
  readonly upTo: number;
  readonly slots: number;
  readonly arrival: number;
  readonly landable: number;
  readonly bodies: number;
}

/** What the results on the page are set against: the most of each. */
export function pageFigures(
  systems: readonly EconomySystem[],
  context: Pick<EconomyFindContext, 'economies'>,
): PageFigures {
  const asked = context.economies.length;
  const scores = systems.map(upToOf).filter((one) => one !== null);
  const words = new Set(scores.map(amount));
  const level =
    asked === 1 && scores.length > 1 && words.size === 1
      ? amount(scores[0])
      : null;
  const rooms = systems.map((system) => system.card?.room);
  return {
    bySlots: asked === 0 || level !== null,
    level,
    upTo: most([
      FULL,
      ...systems.flatMap(
        (system) =>
          first(system)?.numbers.map((numbers) => numbers.ground_part) ?? [],
      ),
    ]),
    slots: most(systems.map(slotsOf)),
    arrival: most(systems.map((system) => arrivalOf(system) ?? 0)),
    landable: most(rooms.map((room) => room?.landable_bodies ?? 0)),
    bodies: most(rooms.map((room) => room?.bodies_known ?? 0)),
  };
}

/** How far the body to build at is from where a ship arrives. */
export function arrivalOf(system: EconomySystem): number | null {
  const body = first(system)?.body;
  if (!body) return null;
  if (body.is_main_star) return 0;
  const distance = body.distance_from_arrival_ls;
  return typeof distance === 'number' && Number.isFinite(distance)
    ? distance
    : null;
}

const farText = (arrival: number | null): string | null =>
  arrival === null ? null : `${figure(Math.round(arrival))} ls`;

function slotsDial(system: EconomySystem, page: PageFigures): Dial[] {
  const room = system.card?.room;
  if (!room || room.bodies_known === 0) return [];
  return [
    {
      label: SLOTS,
      text: slotsText(room),
      value: room.ground_slots,
      max: page.slots,
    },
  ];
}

/**
 * A result's gauge: how far the economy can be built up there, one for each of
 * a pair. With no economy asked for, or where every result comes to the same
 * score, it is the room on the ground instead. The best result, which is
 * shown large, keeps the score.
 */
export function dialsOf(
  system: EconomySystem,
  context: Pick<EconomyFindContext, 'economies'>,
  page: PageFigures,
  best = false,
): Dial[] {
  const asked = context.economies.length;
  if (asked === 0 || (page.bySlots && !best)) return slotsDial(system, page);
  return (first(system)?.numbers ?? []).map((numbers) => ({
    label: asked > 1 ? economyLabel(numbers.economy) : 'up to',
    text: amount(numbers.ground_part),
    value: numbers.ground_part,
    max: page.upTo,
  }));
}

export interface Bar extends Dial {
  /** Better small, such as a distance. */
  readonly cool: boolean;
}

export const ARRIVAL = 'From the main star';

/** The lines to compare by, without what the gauge already says. */
export function barsOf(
  system: EconomySystem,
  page: PageFigures,
  gaugeHasSlots: boolean,
): Bar[] {
  const room = system.card?.room;
  if (!room) return [];
  const bars: Bar[] = [];
  const arrival = arrivalOf(system);
  if (arrival !== null)
    bars.push({
      label: ARRIVAL,
      text: farText(arrival) ?? '',
      value: arrival,
      max: page.arrival,
      cool: true,
    });
  if (room.bodies_known === 0) return bars;
  if (!gaugeHasSlots)
    bars.push({
      label: 'Ground slots',
      text: slotsText(room),
      value: room.ground_slots,
      max: page.slots,
      cool: false,
    });
  bars.push(
    {
      label: 'Landable',
      text: figure(room.landable_bodies),
      value: room.landable_bodies,
      max: page.landable,
      cool: false,
    },
    {
      label: bodiesMissing(room) ? 'Bodies known' : 'Bodies',
      text: bodiesMissing(room)
        ? `${figure(room.bodies_known)} of ${figure(room.bodies_total ?? 0)}`
        : figure(room.bodies_known),
      value: room.bodies_known,
      max: page.bodies,
      cool: false,
    },
  );
  return bars;
}

/** What else the port there would start with, for an economy asked for. */
export function alsoThere(
  system: EconomySystem,
  context: Pick<EconomyFindContext, 'economies'>,
): string | null {
  const others = first(system)?.also_at_that_port ?? [];
  if (context.economies.length === 0 || others.length === 0) return null;
  return `also ${others
    .map((other) => `${economyLabel(other.economy)} ${amount(other.value)}`)
    .join(', ')}`;
}

/** A port there with no other economy, where one economy or a pair is asked. */
export const isPure = (
  system: EconomySystem,
  context: Pick<EconomyFindContext, 'economies'>,
): boolean =>
  context.economies.length > 0 &&
  system.card?.picks.length === 1 &&
  system.card.picks[0].also_at_that_port.length === 0;

/** What to take care with: a bug of the game, or a place out of date. */
export const needsCare = (system: EconomySystem): boolean =>
  system.card !== null &&
  system.card !== undefined &&
  (system.card.picks.some((pick) => pick.warnings.length > 0) ||
    system.card.in_step === false);

export interface Leader {
  readonly what: string;
  readonly name: string;
  readonly figure: string;
  readonly id: string;
}

/** Fewer results than this need no help to choose between. */
const ENOUGH = 3;

/**
 * The ones to look at first among those on the page: the system that leads
 * the rest in each thing, and the nearest pure one where they are not all.
 */
export function leaders(
  systems: readonly EconomySystem[],
  context: Pick<EconomyFindContext, 'economies'>,
  near: string | null,
): Leader[] {
  if (systems.length < ENOUGH) return [];
  const nameOf = (system: EconomySystem) =>
    system.name ?? `System ${system.id64}`;
  const found: Leader[] = [];
  const lead = (
    what: string,
    value: (system: EconomySystem) => number | null,
    text: (value: number, system: EconomySystem) => string,
    better: 'most' | 'least',
  ): void => {
    const rated = systems
      .map((system) => ({ system, value: value(system) }))
      .filter((one): one is { system: EconomySystem; value: number } =>
        Number.isFinite(one.value),
      );
    if (new Set(rated.map((one) => one.value)).size < 2) return;
    const top = rated.reduce((a, b) =>
      (better === 'most' ? b.value > a.value : b.value < a.value) ? b : a,
    );
    found.push({
      what,
      name: nameOf(top.system),
      figure: text(top.value, top.system),
      id: top.system.id64,
    });
  };
  if (near)
    lead(
      `Nearest to ${near}`,
      (system) => system.distance ?? null,
      (value) => `${value.toFixed(1)} ly`,
      'least',
    );
  lead(
    'Nearest to the main star',
    arrivalOf,
    (value) => farText(value) ?? '',
    'least',
  );
  lead(
    'Most ground slots',
    (system) => system.card?.room.ground_slots ?? null,
    (_, system) => slotsText(system.card!.room),
    'most',
  );
  lead(
    'Most landable bodies',
    (system) => system.card?.room.landable_bodies ?? null,
    (landable) => figure(landable),
    'most',
  );
  // Of the pure ones the one nearest to the main star, where they are not all pure.
  const pure = systems.filter((system) => isPure(system, context));
  if (pure.length > 0 && pure.length < systems.length) {
    const far = (system: EconomySystem) => arrivalOf(system) ?? Infinity;
    const top = pure.reduce((a, b) => (far(b) < far(a) ? b : a));
    found.push({
      what: `${context.economies.length > 1 ? 'Pure pair' : 'Pure'}, nearest to the main star`,
      name: nameOf(top),
      figure: farText(arrivalOf(top)) ?? amount(upToOf(top) ?? 0),
      id: top.id64,
    });
  }
  return found;
}
