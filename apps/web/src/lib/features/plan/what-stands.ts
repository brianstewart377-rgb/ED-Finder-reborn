// "Start from what stands here": the builds that stand in a member's colony,
// or are being built there, as steps of a plan. The site knows most of each
// one: its name, whether it is finished, where a port on the ground is, and by
// the game's own list of goods which kind of build it is. What it does not
// know is asked, with the likely answers first. Nothing is taken for known
// that is not, and nothing is written until the member presses.
import type { PlanCargoFiguresV1, StandingBuild } from '$lib/api/client';
import type { PlanFacilityV1 } from '$lib/api';
import { plainName, planStep, type JoinedSites } from './haul-sites';
import { facilityFitsLocation, type PlannerLocation } from './locations';
import {
  facilitySlotKind,
  MAX_SITES,
  type PlannerModel,
  type PlannerSite,
} from './model';
import { ALIKE, apart } from './new-site';

/** Kinds of build it could be, or bodies it could be at. */
export interface Choice<T extends string = string> {
  /** The one answer, where the game says it. */
  known: T | null;
  /** Where it is not known: the likely ones, the likeliest first. */
  likely: T[];
  /** Every other one that is possible. */
  others: T[];
  /** The likely one where there is only one: chosen to start with, and said to
   * be no more than likely. */
  guess?: T;
}

/** A finished colonisation ship the game gave no name: which port it became,
 * only the member can say. */
export interface Ship {
  /** The ports in orbit that no building site is known for. */
  ports: StandingBuild[];
  /** The number of the one it became; null: none of these; undefined: nobody
   * has said yet. The only one there is, is chosen to start with. */
  port: number | null | undefined;
}

/** What the member said each such ship became, by the ship's market number. */
export type Became = Readonly<Record<string, number | null>>;

export interface StandingRow {
  /** Tells the row from the others, and its step once it is one. */
  id: string;
  build: StandingBuild;
  facility: Choice;
  body: Choice;
  /** Steps of the plan it may be, that no real site is yet. */
  steps: string[];
  /** The one of them it must be: the same kind of build at the same body. */
  step: string | null;
  /** Where it is a colonisation ship that may be one of the ports. With one
   * of them chosen the row is both: the ship's list of goods, and the port. */
  ship: Ship | null;
}

export interface Answer {
  facility: string | null;
  body: string | null;
  /** It is this step of the plan; null: a new one. Undefined: it may be one
   * of its steps, and nobody has said yet. */
  step: string | null | undefined;
  /** Left out for now. */
  out: boolean;
}

const letters = (text: string | null | undefined) =>
  (text ?? '').toLowerCase().replace(/[^a-z]/gu, '');

/** Types that are one kind of build, by the file's word and by the feed's. */
const ONE_KIND: Readonly<Record<string, string>> = {
  coriolisstarport: 'coriolis_station',
  coriolis: 'coriolis_station',
  orbisstarport: 'orbis_t3',
  orbis: 'orbis_t3',
  ocellusstarport: 'ocellus_station',
  ocellus: 'ocellus_station',
  dodecstarport: 'dodecahedron_t3',
  dodec: 'dodecahedron_t3',
  asteroidbase: 'asteroid_base',
  planetaryport: 'planetary_port',
  craterport: 'planetary_port',
};
/** Types that are one of a family: how the ids of its members begin. */
const FAMILY: Readonly<Record<string, string>> = {
  outpost: 'orbital_outpost_',
  planetaryoutpost: 'surface_planetary_port_outpost_',
  crateroutpost: 'surface_planetary_port_outpost_',
  settlement: 'surface_settlement_',
  surfacesettlement: 'surface_settlement_',
  onfootsettlement: 'surface_settlement_',
};

function choice<T extends string>(likely: T[], all: readonly T[]): Choice<T> {
  return {
    known: null,
    likely,
    others: all.filter((one) => !likely.includes(one)),
  };
}
const known = (one: string): Choice => ({ known: one, likely: [], others: [] });

/**
 * Which kind of build it is. The game's own list of goods says so for most:
 * those facilities have a list no other has. Else the station's type does, or
 * says the family, and its economies which of the family is likelier.
 */
export function facilityOf(
  build: StandingBuild,
  facilities: readonly PlanFacilityV1[],
  figures: PlanCargoFiguresV1 | null,
): Choice {
  const possible = facilities.filter(
    (one) => !build.place || facilitySlotKind(one) === build.place,
  );
  const byType = ONE_KIND[letters(build.kind)];
  if (Object.keys(build.asked).length > 0 && figures) {
    const near = possible
      .flatMap((one) => {
        const takes = figures.facilities[one.id];
        if (!takes) return [];
        const goods = (build.first && takes.first_port) || takes.goods;
        return [{ id: one.id, off: apart(build.asked, goods) }];
      })
      .filter(({ off }) => off < ALIKE)
      .sort((a, b) => a.off - b.off);
    // Alike to the tonne, or nearly: the list cannot tell them apart.
    const alike = near.filter(({ off }) => off - near[0].off < ALIKE / 2);
    if (alike.length === 1) return known(alike[0].id);
    if (alike.length > 1) {
      if (alike.some(({ id }) => id === byType)) return known(byType);
      return choice(
        byEconomy(
          alike.map(({ id }) => id),
          build,
          facilities,
        ),
        possible.map((one) => one.id),
      );
    }
  }
  if (byType && facilities.some((one) => one.id === byType))
    return known(byType);
  const family = FAMILY[letters(build.kind)];
  const members = family
    ? possible.filter((one) => one.id.startsWith(family))
    : [];
  // Nobody can dock at an installation or a hub. So a finished build that is
  // no station is one of those, and a station is none of them.
  const docks = (one: PlanFacilityV1) =>
    one.is_port || one.id.startsWith(FAMILY.settlement);
  const fits = build.finished
    ? possible.filter((one) => docks(one) === Boolean(build.port_id))
    : possible;
  return choice(
    byEconomy(
      members.map((one) => one.id),
      build,
      facilities,
    ),
    (members.length ? members : fits).map((one) => one.id),
  );
}

/** Whether what is known of a ship's goods and of a port's type can be one
 * kind of build. A port of another kind is offered, but not chosen. */
function couldBecome(
  ship: StandingBuild,
  port: StandingBuild,
  facilities: readonly PlanFacilityV1[],
  figures: PlanCargoFiguresV1 | null,
): boolean {
  const kinds = (build: StandingBuild) => {
    const {
      known: one,
      likely,
      others,
    } = facilityOf(build, facilities, figures);
    return one !== null ? [one] : likely.length > 0 ? likely : others;
  };
  const its = kinds(port);
  return kinds({ ...ship, port_id: port.port_id }).some((one) =>
    its.includes(one),
  );
}

/** The facilities whose own economy the port has, the stronger first; then
 * those whose pads fit. All of them stay in the list. */
function byEconomy(
  ids: string[],
  build: StandingBuild,
  facilities: readonly PlanFacilityV1[],
): string[] {
  const rank = (id: string) => {
    const facility = facilities.find((one) => one.id === id)!;
    const place = build.economies.indexOf(facility.economy ?? '');
    const large = facility.pad_size === 'L';
    const pads =
      typeof build.large_pads === 'number' && large !== build.large_pads > 0
        ? 0.5
        : 0;
    return (place === -1 ? build.economies.length : place) + pads;
  };
  return [...ids].sort((a, b) => rank(a) - rank(b));
}

/** How far from the star a body may be from what the station was, in light
 * seconds, and still be a likely one: both move. */
const NEAR_LS = 25;

/**
 * Which body it is at. The game says it for a finished port on the ground. Of
 * the others the site says which bodies it can be at, by the member's journals
 * and by how far each ever is from the star (haul/which_body.py). Where that
 * says nothing, the ones about as far from the star are the likely ones.
 */
export function bodyOf(
  build: StandingBuild,
  facility: PlanFacilityV1 | undefined,
  locations: readonly PlannerLocation[],
): Choice {
  const fits = locations.filter((one) =>
    facility
      ? facilityFitsLocation(facility, one)
      : build.place !== 'surface' || one.is_landable !== false,
  );
  const named = build.body
    ? locations.find((one) => plainName(one.name) === plainName(build.body))
    : undefined;
  if (named) return known(named.body_ref);
  // An asteroid base is at a belt or a ring, which the site does not tell apart.
  const inRing = facility?.allowed_location.toLowerCase().includes('ring');
  const left = inRing
    ? []
    : (build.likely ?? []).flatMap(
        (name) =>
          fits.find((one) => plainName(one.name) === plainName(name))
            ?.body_ref ?? [],
      );
  if (left.length > 0) {
    const all = choice(
      left,
      fits.map((one) => one.body_ref),
    );
    return left.length === 1 ? { ...all, guess: left[0] } : all;
  }
  const at = build.distance_ls;
  const away = (one: PlannerLocation) => {
    const from = one.body?.distance_from_arrival_ls;
    return typeof at === 'number' && typeof from === 'number'
      ? Math.abs(from - at)
      : Infinity;
  };
  return choice(
    fits
      .filter((one) => away(one) <= Math.max(NEAR_LS, (at ?? 0) * 0.005))
      .sort((a, b) => away(a) - away(b))
      .slice(0, 8)
      .map((one) => one.body_ref),
    fits.map((one) => one.body_ref),
  );
}

const isNamelessShip = (build: StandingBuild) =>
  build.first && build.finished && !build.port_id && !build.name;
const mayBeItsPort = (build: StandingBuild) =>
  build.finished &&
  build.place === 'orbital' &&
  Boolean(build.port_id) &&
  !build.site_id &&
  !build.first;

/** The ship and the port it became, as the one build they are. */
function asOne(ship: StandingBuild, port: StandingBuild): StandingBuild {
  const days = [ship.finished_at, port.finished_at].filter((day) => !!day);
  return {
    ...port,
    site_id: ship.site_id,
    first: true,
    asked: ship.asked,
    body: port.body ?? ship.body,
    likely: port.likely?.length ? port.likely : ship.likely,
    distance_ls: port.distance_ls ?? ship.distance_ls,
    finished_at: days.sort()[0] ?? null,
  };
}

const rowId = (build: StandingBuild, place: number) =>
  `game:${build.site_id ?? build.port_id ?? `${place}`}`;

/** The builds that stand and are no step of the plan yet, each with what is
 * known of it and what has to be asked. */
export function rowsFor({
  builds,
  model,
  joined,
  facilities,
  locations,
  figures,
  became = {},
}: {
  builds: readonly StandingBuild[];
  model: PlannerModel;
  joined: JoinedSites;
  facilities: readonly PlanFacilityV1[];
  locations: readonly PlannerLocation[];
  figures: PlanCargoFiguresV1 | null;
  became?: Became;
}): StandingRow[] {
  interface Found {
    id: string;
    build: StandingBuild;
    step: string | null;
    ship: Ship | null;
  }
  const taken = new Set<string>();
  const inPlan: Found[] = [];
  let left: Found[] = [];
  builds.forEach((build, place) => {
    const id = rowId(build, place);
    // By either number of it, then by the name.
    const at =
      planStep(
        { market_id: build.site_id ?? 0, site_name: null },
        model.sites,
        joined,
      ) ??
      planStep(
        { market_id: build.port_id ?? 0, site_name: build.name },
        model.sites,
        joined,
      );
    // By the link or the name; a step put in from here has the build's own id.
    // One the plan has as demolished is a step too: the game's file may still
    // have it standing for a while.
    const step =
      at !== null
        ? model.sites[at]
        : model.sites.find(
            (one) =>
              one.site_id === id ||
              one.site_id === joined[`${build.site_id}`] ||
              one.site_id === joined[`${build.port_id}`] ||
              (one.status === 'demolished' &&
                plainName(one.name) !== '' &&
                plainName(one.name) === plainName(build.name)),
          );
    if (
      step &&
      (!taken.has(step.site_id) ||
        // The port its ship became: one step, linked to both.
        step.site_id === joined[`${build.port_id}`])
    ) {
      taken.add(step.site_id);
      inPlan.push({ id, build, step: step.site_id, ship: null });
    } else left.push({ id, build, step: null, ship: null });
  });
  const isGone = (id: string | null) =>
    model.sites.some(
      (step) => step.site_id === id && step.status === 'demolished',
    );
  const said = new Set<number>();
  for (const row of left.filter(({ build }) => isNamelessShip(build))) {
    const ports = [...left, ...inPlan].filter(
      ({ build, step }) =>
        mayBeItsPort(build) && !said.has(build.port_id!) && !isGone(step),
    );
    if (ports.length === 0) continue;
    const alone =
      ports.length === 1 &&
      couldBecome(row.build, ports[0].build, facilities, figures)
        ? ports[0].build.port_id!
        : undefined;
    const answer = became[`${row.build.site_id}`];
    const port =
      answer === null || ports.some(({ build }) => build.port_id === answer)
        ? answer
        : alone;
    row.ship = { ports: ports.map(({ build }) => build), port };
    const chosen = ports.find(({ build }) => build.port_id === port);
    if (!chosen) continue;
    said.add(chosen.build.port_id!);
    row.build = asOne(row.build, chosen.build);
    row.step = chosen.step;
    left = left.filter((one) => one !== chosen);
  }
  // A step that is such a ship and no port yet may be one of the ports.
  const shipSteps = new Set(
    inPlan
      .filter(({ build }) => isNamelessShip(build))
      .map(({ step }) => step!)
      .filter(
        (step) => !inPlan.some((one) => one.step === step && one.build.port_id),
      ),
  );
  const rows = left.map(({ id, build, step, ship }): StandingRow => {
    const facility = facilityOf(build, facilities, figures);
    const body = bodyOf(
      build,
      facilities.find((one) => one.id === facility.known),
      locations,
    );
    const steps = step === null ? [] : [step];
    return { id, build, facility, body, steps, step, ship };
  });
  // A step that no real site is yet may be one of these: adding it again
  // would have it twice.
  const isFree = (step: string, row: StandingRow) =>
    !taken.has(step) || (shipSteps.has(step) && mayBeItsPort(row.build));
  const free = model.sites.filter((step) => step.status !== 'demolished');
  for (const row of rows) {
    if (row.step !== null) continue;
    const could = (all: Choice, one: string | null) =>
      all.known === null
        ? all.likely.includes(one ?? '') || all.others.includes(one ?? '')
        : all.known === one;
    const steps = free.filter(
      (step) =>
        isFree(step.site_id, row) &&
        could(row.facility, step.facility_id) &&
        (step.body_ref === null || could(row.body, step.body_ref)),
    );
    const sure = steps.filter(
      (step) =>
        row.facility.known === step.facility_id &&
        row.body.known !== null &&
        row.body.known === step.body_ref,
    );
    row.steps = steps.map((step) => step.site_id);
    if (sure.length > 0) {
      row.step = sure[0].site_id;
      taken.add(row.step);
      shipSteps.delete(row.step);
    }
  }
  for (const row of rows)
    row.steps = row.steps.filter(
      (step) => step === row.step || isFree(step, row),
    );
  return rows;
}

/** Whether nobody has said yet which port this colonisation ship became. */
export function isOpenShip(row: StandingRow): boolean {
  return row.ship !== null && row.ship.port === undefined;
}

/** What is known of a row, as its answers to start with. */
export function startOf(row: StandingRow): Answer {
  return {
    facility: row.facility.known,
    body: row.body.known ?? row.body.guess ?? null,
    step:
      row.step ?? (row.steps.length > 0 || isOpenShip(row) ? undefined : null),
    out: false,
  };
}

/** Whether the member has to say something before the row can go in. The body
 * may stay open: the step then has none yet. */
export function isAsked(row: StandingRow): boolean {
  return (
    row.ship !== null ||
    (row.step === null &&
      (row.facility.known === null ||
        (row.body.known === null && !row.body.guess) ||
        row.steps.length > 0))
  );
}

/** The bodies that any one of these builds can be at: the ones likely for all
 * of them first. For saying it once for several. */
export function bodiesForAll(all: readonly Choice[]): Choice {
  const can = (one: Choice) => [...one.likely, ...one.others];
  const [first, ...rest] = all;
  if (!first) return choice<string>([], []);
  const every = can(first).filter((ref) =>
    rest.every((one) => can(one).includes(ref)),
  );
  return choice(
    every.filter((ref) => all.every((one) => one.likely.includes(ref))),
    every,
  );
}

export function goesIn(answer: Answer): boolean {
  if (answer.out || answer.step === undefined) return false;
  return answer.step !== null || answer.facility !== null;
}

/**
 * The system's first port, among the builds that go in an empty plan. The
 * game says it only where the member read its colonisation ship. Otherwise it
 * is the first of the ports as they stand, the oldest as far as is known: the
 * member is then asked, with that one first.
 */
export function firstPorts(
  rows: readonly StandingRow[],
  answers: Readonly<Record<string, Answer>>,
  facilities: readonly PlanFacilityV1[],
): { known: boolean; ports: StandingRow[] } {
  const ports = rows.filter((row) => {
    const answer = answers[row.id] ?? startOf(row);
    return (
      goesIn(answer) &&
      answer.step === null &&
      facilities.find((one) => one.id === answer.facility)?.is_port
    );
  });
  const first = ports.filter(({ build }) => build.first);
  return first.length > 0
    ? { known: true, ports: first }
    : { known: ports.length < 2, ports };
}

export interface Put {
  model: PlannerModel;
  /** Each real site and the step it now is. */
  links: { marketId: number; stepId: string }[];
  added: number;
  matched: number;
}

/**
 * The plan with these builds in it: the finished ones in the order they were
 * built, before anything still planned, then the ones being built. An empty
 * plan gets the system's first port as its first step.
 */
export function putIn(
  model: PlannerModel,
  rows: readonly StandingRow[],
  answers: Readonly<Record<string, Answer>>,
  facilities: readonly PlanFacilityV1[],
  /** The row of the first port, where the member said it. */
  said: string | null = null,
): Put {
  const links: Put['links'] = [];
  let sites = [...model.sites];
  const steps: PlannerSite[] = [];
  let matched = 0;
  for (const row of rows) {
    const answer = answers[row.id] ?? startOf(row);
    if (!goesIn(answer)) continue;
    const { build } = row;
    const status = build.finished ? 'complete' : 'building';
    const name = (build.name ?? '').trim().slice(0, 64);
    let id = row.id;
    if (typeof answer.step === 'string') {
      id = answer.step;
      matched += 1;
      sites = sites.map((step) =>
        step.site_id === id
          ? {
              ...step,
              // Never backwards, as when a site is linked by hand.
              status: step.status === 'complete' ? step.status : status,
              name: step.name || name,
              body_ref: step.body_ref ?? answer.body,
            }
          : step,
      );
    } else {
      const facility = facilities.find((one) => one.id === answer.facility)!;
      steps.push({
        schema: 'cpe_site_v1',
        site_id: id,
        facility_id: facility.id,
        slot_kind: facilitySlotKind(facility),
        status,
        name,
        body_ref: answer.body,
      });
    }
    // The port as well, where neither its id nor its name says which step it
    // is: it became of a ship, or the member said the step.
    const both = row.ship !== null || typeof answer.step === 'string';
    for (const number of new Set([build.site_id, both ? build.port_id : null]))
      if (number) links.push({ marketId: number, stepId: id });
  }
  if (sites.length === 0) {
    // The plan's first step is the system's first port.
    const { ports } = firstPorts(rows, answers, facilities);
    const port = ports.find(({ id }) => id === said) ?? ports[0];
    const first = steps.findIndex((step) => step.site_id === port?.id);
    if (first > 0) steps.unshift(...steps.splice(first, 1));
    sites = steps;
  } else if (steps.length > 0) {
    const at = (status: PlannerSite['status'][]) =>
      sites.findLastIndex((step) => status.includes(step.status)) + 1;
    const done = steps.filter((step) => step.status === 'complete');
    const going = steps.filter((step) => step.status !== 'complete');
    // The first step stays the first: it is the Primary Port.
    const after = Math.max(1, at(['complete', 'demolished']));
    sites = [...sites.slice(0, after), ...done, ...sites.slice(after)];
    const then = Math.max(1, at(['complete', 'demolished', 'building']));
    sites = [...sites.slice(0, then), ...going, ...sites.slice(then)];
  }
  if (sites.length > MAX_SITES)
    throw new Error(`A plan can contain at most ${MAX_SITES} sites.`);
  return {
    model: { ...model, sites },
    links,
    added: steps.length,
    matched,
  };
}

/** The rows of a newer answer that are news to somebody who has the older one
 * before them: not there before, or finished since. A finished build that has
 * only got its other number since (its site's, then its port's) is not. */
export function newSince(
  before: readonly StandingRow[],
  now: readonly StandingRow[],
): StandingRow[] {
  return now.filter(
    ({ id, build }) =>
      !before.some(
        (one) =>
          (one.build.finished || !build.finished) &&
          (one.id === id ||
            (plainName(build.name) !== '' &&
              plainName(one.build.name) === plainName(build.name))),
      ),
  );
}

/** "2 more have been built since", "1 more has been built since, and 1
 * started". */
export function sinceWords(
  builds: readonly Pick<StandingBuild, 'finished'>[],
): string {
  const done = builds.filter((one) => one.finished).length;
  const going = builds.length - done;
  const more = (count: number) =>
    `${count} more ${count === 1 ? 'has' : 'have'}`;
  if (!done) return `${more(going)} been started since`;
  return `${more(done)} been built since${going ? `, and ${going} started` : ''}`;
}

/** "17 finished builds and 5 being built". */
export function countWords(
  builds: readonly Pick<StandingBuild, 'finished'>[],
): string {
  const done = builds.filter((one) => one.finished).length;
  const going = builds.length - done;
  const finished = `${done} finished ${done === 1 ? 'build' : 'builds'}`;
  if (!going) return finished;
  return done
    ? `${finished} and ${going} being built`
    : `${going} ${going === 1 ? 'build' : 'builds'} being built`;
}
