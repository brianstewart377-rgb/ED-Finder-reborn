// What Find advised, carried to Plan by "Plan here" in the page's address:
// the body to build the port at, the economies, and what to put beside it.
// It is only said there, with two buttons; nothing goes into the plan by it.
import type { EconomyCardPick, PlanBodiesV1 } from '$lib/api/client';
import {
  ECONOMY_NAMES,
  isEconomyName,
} from '$lib/features/explore/economy-state';
import {
  economiesLabel,
  economyLabel,
  facilityWords,
  inWords,
  mainWay,
} from '$lib/features/explore/economy-words';
import { FACILITY_NAMES, onTheGround } from '$lib/words/facilities';
import type { CountedSlots } from './counted-slots';
import type { PlannerLocation } from './locations';
import { locationSlots, type PlannerModel } from './model';
import type { Ask } from './propose';

export interface AdvisedBuilds {
  readonly economy: (typeof ECONOMY_NAMES)[number];
  /** A facility of the catalogue; '' for a small port of the economy. */
  readonly facility: string;
  /** How many on the ground; 0 for as many as fit in orbit, or for one of the
   * ground that is given no slot. */
  readonly count: number;
}
export interface FindAdvice {
  readonly body: string;
  /** One for each economy, one or two. */
  readonly builds: readonly AdvisedBuilds[];
}

const PARAM = 'find';

/** Plan's address for a system, with what Find says of it first. The member's
 * own count of the body's ground slots stands in for the predicted one. */
export function planHereQuery(
  system: { id64: string; card: { picks: EconomyCardPick[] } | null },
  counted: CountedSlots | null = null,
): string {
  const params = new URLSearchParams({ system: system.id64 });
  const pick = system.card?.picks[0];
  if (pick) {
    const mine =
      pick.numbers.length === 1 ? counted?.at(pick.body.id).ground : null;
    const builds = pick.numbers.map((numbers) => {
      const way = mainWay(numbers);
      const count =
        way?.where === 'surface' ? (mine ?? numbers.ground_slots_used) : 0;
      return [numbers.economy, way?.facility_ids[0] ?? '', count].join('*');
    });
    params.set(PARAM, [pick.body.id, ...builds].join('.'));
  }
  return params.toString();
}

/** What an address carries from Find; null for nothing, or anything else. */
export function readFindAdvice(params: URLSearchParams): FindAdvice | null {
  const [body, ...rest] = (params.get(PARAM) ?? '').split('.');
  if (!/^\d{1,20}$/u.test(body) || rest.length < 1 || rest.length > 2)
    return null;
  const builds = rest.flatMap((one): AdvisedBuilds[] => {
    const [economy, facility, count, ...more] = one.split('*');
    return isEconomyName(economy) &&
      (facility === '' || Object.hasOwn(FACILITY_NAMES, facility)) &&
      /^\d{1,2}$/u.test(count) &&
      !more.length
      ? [{ economy, facility, count: Number(count) }]
      : [];
  });
  return builds.length === rest.length ? { body, builds } : null;
}

export function withoutFindAdvice(source: URL): URL {
  const url = new URL(source);
  url.searchParams.delete(PARAM);
  return url;
}

/** "Refinery at body 2, a port and 7 Refinery hubs". An economy that is given
 * no slot, and whose builds stand on the ground, has only what the port itself
 * starts with. */
export function adviceWords(advice: FindAdvice, where: string): string {
  const startsWith = advice.builds.filter(
    ({ facility, count }) => count === 0 && onTheGround(facility),
  );
  const built = advice.builds.filter((one) => !startsWith.includes(one));
  const things = built.map(({ economy, facility, count }) => {
    const name = facility
      ? facilityWords([facility])
      : `small ${economyLabel(economy)} port`;
    if (count === 0) return `${name}s in orbit`;
    return `${count} ${name}${count === 1 ? '' : 's'}`;
  });
  const economies = economiesLabel(advice.builds.map((one) => one.economy));
  const says = `${economies} at ${where}, ${inWords(['a port', ...things], 'and')}`;
  if (!startsWith.length) return says;
  const few = inWords(
    startsWith.map((one) => economyLabel(one.economy)),
    'and',
  );
  return `${says}. ${few} ${startsWith.length === 1 ? 'is' : 'are'} only what the port starts with`;
}

/** The same as a request to the solver: that port, with its economies. */
export function askOf(advice: FindAdvice): Ask {
  return {
    body_ref: advice.body,
    first: advice.builds[0].economy,
    second: advice.builds[1]?.economy ?? '',
  };
}

/** Whether the solver can work with it. It never guesses orbital slots: with
 * none counted it can only found a port on the ground, and with no ground
 * either, none at all. False for a body the system does not have. */
export function canWorkOut(
  advice: FindAdvice,
  model: PlannerModel,
  bodies: PlanBodiesV1,
  locations: readonly PlannerLocation[],
): boolean {
  const place = locations.find((one) => one.body_ref === advice.body);
  if (!place) return false;
  const slots = locationSlots(model, bodies, advice.body);
  return (
    model.sites.some((site) => site.body_ref === advice.body) ||
    (slots?.orbital_slots ?? 0) > 0 ||
    (place.is_landable === true && (slots?.surface_slots ?? 0) > 0)
  );
}
