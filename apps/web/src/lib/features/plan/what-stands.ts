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
}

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
 * Which body it is at. The game says it for a port on the ground. For one in
 * orbit it says only how far from the star it is, so the bodies at about that
 * distance are the likely ones.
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
}: {
  builds: readonly StandingBuild[];
  model: PlannerModel;
  joined: JoinedSites;
  facilities: readonly PlanFacilityV1[];
  locations: readonly PlannerLocation[];
  figures: PlanCargoFiguresV1 | null;
}): StandingRow[] {
  const taken = new Set<string>();
  const left = builds.flatMap((build, place) => {
    const id = rowId(build, place);
    const at = planStep(
      { market_id: build.site_id ?? 0, site_name: build.name },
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
              (one.status === 'demolished' &&
                plainName(one.name) !== '' &&
                plainName(one.name) === plainName(build.name)),
          );
    if (step && !taken.has(step.site_id)) {
      taken.add(step.site_id);
      return [];
    }
    return [{ id, build }];
  });
  const rows = left.map(({ id, build }): StandingRow => {
    const facility = facilityOf(build, facilities, figures);
    const body = bodyOf(
      build,
      facilities.find((one) => one.id === facility.known),
      locations,
    );
    return { id, build, facility, body, steps: [], step: null };
  });
  // A step that no real site is yet may be one of these: adding it again
  // would have it twice.
  const free = model.sites.filter(
    (step) => !taken.has(step.site_id) && step.status !== 'demolished',
  );
  for (const row of rows) {
    const could = (all: Choice, one: string | null) =>
      all.known === null
        ? all.likely.includes(one ?? '') || all.others.includes(one ?? '')
        : all.known === one;
    const steps = free.filter(
      (step) =>
        !taken.has(step.site_id) &&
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
    }
  }
  for (const row of rows)
    row.steps = row.steps.filter(
      (step) => step === row.step || !taken.has(step),
    );
  return rows;
}

/** What is known of a row, as its answers to start with. */
export function startOf(row: StandingRow): Answer {
  return {
    facility: row.facility.known,
    body: row.body.known,
    step: row.step ?? (row.steps.length > 0 ? undefined : null),
    out: false,
  };
}

/** Whether the member has to say something before the row can go in. The body
 * may stay open: the step then has none yet. */
export function isAsked(row: StandingRow): boolean {
  return (
    row.step === null &&
    (row.facility.known === null ||
      row.body.known === null ||
      row.steps.length > 0)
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
    if (build.site_id) links.push({ marketId: build.site_id, stepId: id });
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
