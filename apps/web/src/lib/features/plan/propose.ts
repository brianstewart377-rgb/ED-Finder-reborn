// "Work it out for me" (roadmap S4 and S5): what the page asks of the
// solver's route, and what it does with the answer. The member says which of
// the system's stats should be better, and by how much, or what market a port
// should have, or both. The route gives a range of layouts, from the cheapest
// that does it to the strongest; the page shows them as the stops of a slider.
import { figure } from '$lib/words/figures';
import type {
  PlanBodiesV1,
  PlanFacilityV1,
  PlanProposalV1,
  PlanProposeRequestV1,
  PlanRequestV1,
} from '$lib/api';
import type { PlanKeepFreeV1 } from '$lib/api/client';
import { ratingEconomyLabel } from '$lib/components/system-detail-format';
import { facilityFitsLocation, type PlannerLocation } from './locations';
import {
  surfaceSlotPrediction,
  type PlannerModel,
  type PlannerSite,
} from './model';

import { STAT_ROWS, type PlanStats } from './stats-presentation';

/** What the whole thing is called, wherever a member meets it. */
export const PROPOSE_NAME = 'Work it out for me';

/** What is known of demolishing (Frontier's notes of 29 September 2025 and 1
 * July 2026, the Mega Guide, and players), and that it is not all of it. */
export const DEMOLISH_HELP =
  'The game takes it down at its weekly maintenance. Its points come back; the goods do not. Never offered here: a port, or a build that another one needs. The game may have limits nobody has written down, so check in Architect Mode first.';

/** One market asked for: the port that leads at a body (one is founded
 * where the body has none), its first economy and, if wanted, its second.
 * `first` is empty until it is chosen. `ground`: the port on the ground, where
 * another leads the body from orbit. */
export interface Ask {
  body_ref: string;
  ground?: true;
  first: string;
  second: string;
}

export interface ProposeSwitches {
  /** Every layout uses every free slot that can be used. */
  fill: boolean;
  /** Build around the member's planned sites; otherwise they are set aside. */
  keepPlanned: boolean;
  /** May build on ground slots whose count is a prediction. */
  usePredicted: boolean;
  /** May take down builds that stand, each named in the answer. */
  mayDemolish: boolean;
}

/** What a request for markets alone starts from: how the owner builds. */
export const DEFAULT_SWITCHES: ProposeSwitches = {
  fill: true,
  keepPlanned: false,
  usePredicted: true,
  mayDemolish: false,
};

/** What a request with a stat in it starts from: add to the plan there is,
 * and no more than it takes. */
export const STAT_SWITCHES: ProposeSwitches = {
  fill: false,
  keepPlanned: true,
  usePredicted: true,
  mayDemolish: false,
};

/** The switches the member has set; null for one left as it starts. */
export type ChosenSwitches = {
  [K in keyof ProposeSwitches]: boolean | null;
};

export const NOT_CHOSEN: ChosenSwitches = {
  fill: null,
  keepPlanned: null,
  usePredicted: null,
  mayDemolish: null,
};

/** The switches as they are: the member's own, and for the rest what this
 * kind of request starts from. */
export function switchesFor(
  chosen: ChosenSwitches,
  goals: readonly Goal[],
): ProposeSwitches {
  const usual = goals.length > 0 ? STAT_SWITCHES : DEFAULT_SWITCHES;
  return {
    fill: chosen.fill ?? usual.fill,
    keepPlanned: chosen.keepPlanned ?? usual.keepPlanned,
    usePredicted: chosen.usePredicted ?? usual.usePredicted,
    mayDemolish: chosen.mayDemolish ?? usual.mayDemolish,
  };
}

export type StatName = keyof PlanStats;

/** One of the system's stats, and what it should come to at least with the
 * whole plan built. Null while the member's box is empty. */
export interface Goal {
  stat: StatName;
  at_least: number | null;
}

/** The steps up a member can press instead of typing a figure. */
export const STEPS_UP = [10, 25, 50] as const;

/** A step up from where a stat is, as a whole figure. */
export function stepUp(now: number, by: number): number {
  return Math.ceil(Math.round((now + by) * 100) / 100);
}

export function statLabel(stat: StatName): string {
  return STAT_ROWS.find(([key]) => key === stat)?.[1] ?? stat;
}

/**
 * What a stat's figure means, as far as anyone has written down. No source
 * says which figure makes a system "medium security": the Mega Guide says it
 * is no fixed one, and takes more as the population grows. So the page gives
 * the figure and which way is better, and no more than the guides do.
 */
export const STAT_NOTES: Record<StatName, string> = {
  security:
    'Higher is safer: fewer pirates and more police. The game does not say which figure makes a system low, medium or high security, and players find it takes more as the population grows.',
  tech_level:
    "Higher is better for the shipyard and outfitting. Players' guides say a shipyard needs about 35.",
  wealth:
    'Higher is richer. Nobody has shown for certain what it changes in the game.',
  standard_of_living:
    'Higher is better for the people there. Nobody has shown for certain what it changes in the game.',
  development_level:
    'Higher is more developed. Players think it helps trade grow, but nobody has shown it for certain.',
};

/** The stats worth an "Improve this" in the Summary: each one below nothing,
 * or, where none is, the lowest one. */
export function lowStats(stats: PlanStats): StatName[] {
  const names = STAT_ROWS.map(([key]) => key);
  const below = names.filter((name) => stats[name] < 0);
  if (below.length > 0) return below;
  return [names.reduce((low, name) => (stats[name] < stats[low] ? name : low))];
}

export function emptyAsk(): Ask {
  return { body_ref: '', first: '', second: '' };
}

/** An ask the route can be sent: it names a body and a first economy, and
 * its second economy, if any, is another one. */
export function isComplete(ask: Ask): boolean {
  return ask.body_ref !== '' && ask.first !== '' && ask.second !== ask.first;
}

/** The bodies whose ground-slot count in the page's request is its own
 * prediction, not a count the member entered. */
export function predictedSurfaceRefs(
  model: PlannerModel,
  data: PlanBodiesV1,
  request: PlanRequestV1,
): string[] {
  const known = new Map(data.bodies.map((body) => [body.body_id, body]));
  return (request.bodies ?? [])
    .map((body) => body.body_ref)
    .filter(
      (ref) =>
        model.slots[ref]?.surface_slots == null &&
        surfaceSlotPrediction(known.get(ref)) !== null,
    );
}

/** How many of the system's bodies have no orbital slot count. Orbital
 * slots are never guessed, so nothing is proposed in orbit there. */
export function withoutOrbitalCount(
  request: PlanRequestV1,
  locations: readonly PlannerLocation[],
): number {
  const places = new Set(
    locations
      .filter((location) => location.kind === 'body')
      .map((location) => location.body_ref),
  );
  return (request.bodies ?? []).filter(
    (body) => places.has(body.body_ref) && body.orbital_slots == null,
  ).length;
}

/** A body a market can be asked for at, and the ports the plan has there. */
export interface AskBody {
  body_ref: string;
  /** Sites that are ports at this body, in the plan's order. */
  orbital: PlannerSite[];
  surface: PlannerSite[];
}

/** Every body of the request with the ports that stand there: those built
 * or being built, and the planned ones too when they are kept. The system's
 * first port always stands. */
export function askBodies(
  model: PlannerModel,
  facilities: readonly PlanFacilityV1[],
  request: PlanRequestV1,
  keepPlanned: boolean,
): AskBody[] {
  const ports = new Set(
    facilities
      .filter((facility) => facility.is_port)
      .map((facility) => facility.id),
  );
  const standing = request.sites.filter(
    (site, index) =>
      ports.has(site.facility_id) &&
      site.status !== 'demolished' &&
      (index === 0 || keepPlanned || site.status !== 'planned'),
  );
  const own = new Map(model.sites.map((site) => [site.site_id, site]));
  return (request.bodies ?? []).map((body) => {
    const here = standing
      .filter((site) => site.body_ref === body.body_ref)
      .flatMap((site) => own.get(site.site_id) ?? []);
    return {
      body_ref: body.body_ref,
      orbital: here.filter((site) => site.slot_kind === 'orbital'),
      surface: here.filter((site) => site.slot_kind === 'surface'),
    };
  });
}

/** The ports that can be a system's first, there: small ones first, as most
 * first ports are. */
export function firstPortsFor(
  facilities: readonly PlanFacilityV1[],
  location: PlannerLocation,
): PlanFacilityV1[] {
  return facilities
    .filter(
      (facility) =>
        facility.is_port && facilityFitsLocation(facility, location),
    )
    .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
}

/** What the route is sent. Asks and goals that are not complete are left
 * out. The stats are only spoken of where one is asked for. */
export function toProposeRequest(
  request: PlanRequestV1,
  predicted: readonly string[],
  asks: readonly Ask[],
  switches: ProposeSwitches,
  goals: readonly Goal[] = [],
  weighted = false,
  keepFree: readonly PlanKeepFreeV1[] = [],
): PlanProposeRequestV1 {
  const floors = goals.flatMap((goal) =>
    goal.at_least === null || !Number.isFinite(goal.at_least)
      ? []
      : [{ stat: goal.stat, at_least: goal.at_least }],
  );
  return {
    plan: request,
    predicted_surface_slots: [...predicted],
    targets: asks.filter(isComplete).map((ask) => ({
      body_ref: ask.body_ref,
      ...(ask.ground ? { port: 'surface' as const } : {}),
      first: ask.first,
      ...(ask.second ? { second: ask.second } : {}),
    })),
    fill: switches.fill,
    keep_planned: switches.keepPlanned,
    use_predicted_slots: switches.usePredicted,
    ...(switches.mayDemolish ? { may_demolish: true } : {}),
    ...(floors.length ? { floors } : {}),
    // The answer's stats stand beside the Summary's, whatever was asked for:
    // both are counted the same way.
    ...(floors.length || weighted ? { weighted_stats: weighted } : {}),
    ...(keepFree.length ? { keep_free: [...keepFree] } : {}),
  };
}

/** The plan with a proposed layout taken into it: the sites the layouts set
 * aside go, those to take down first are marked as demolished, and the layout's new sites follow the rest as planned sites, in
 * the order to build them. */
export function takeProposal(
  model: PlannerModel,
  setAside: readonly string[],
  stop: PlanProposalV1,
  newId: () => string = () => crypto.randomUUID(),
): PlannerModel {
  const gone = new Set(setAside);
  const down = new Set((stop.taken_down ?? []).map((site) => site.site_id));
  return {
    ...model,
    sites: [
      ...model.sites
        .filter((site) => !gone.has(site.site_id))
        .map((site) =>
          down.has(site.site_id)
            ? { ...site, status: 'demolished' as const }
            : site,
        ),
      ...stop.new_sites.map((site): PlannerSite => ({
        schema: 'cpe_site_v1',
        site_id: newId(),
        facility_id: site.facility_id,
        body_ref: site.body_ref,
        slot_kind: site.slot_kind,
        status: 'planned',
        name: '',
      })),
    ],
  };
}

/** A strength as the page shows economies: 1 is 100%. */
export function percent(strength: number): string {
  return `${figure(Math.round(strength * 100))}%`;
}

/** A port's economies in words, strongest first, each with what weak
 * links give of it: "Refinery 630% (weak links 30%), Extraction 580% (weak
 * links 400%)". */
export function marketText(
  economies: readonly { name: string; strength: number; weak?: number }[],
  most = 3,
): string {
  return economies
    .slice(0, most)
    .map(
      (economy) =>
        `${ratingEconomyLabel(economy.name)} ${percent(economy.strength)}` +
        (economy.weak ? ` (weak links ${percent(economy.weak)})` : ''),
    )
    .join(', ');
}

/** What to say of a layout whose builds lean on weak links, or null where
 * every build does more. The route counts the builds (`links`); a weak link
 * is 5% whatever is built, so a layout of them hauls a great deal for
 * little, and a member should see that before taking it. */
export function weakLinkNote(stop: PlanProposalV1): string | null {
  if (stop.targets.length === 0) return null;
  const total = stop.new_sites.length;
  const weakOnly = stop.links?.weak_only ?? 0;
  // A build that is there for a stat asked for is not one that does nothing.
  const forStats = stop.new_sites.filter(
    (site) =>
      site.role !== 'port' &&
      site.adds.length === 0 &&
      (stop.floors ?? []).some((floor) => (site.stats?.[floor.stat] ?? 0) > 0),
  ).length;
  const none = (stop.links?.none ?? 0) - forStats;
  const lines: string[] = [];
  if (weakOnly > 0)
    lines.push(
      `${weakOnly} of ${total} builds help the ports you asked about only by weak links (5% each).`,
    );
  if (none > 0)
    lines.push(
      `${none} of ${total} do${none === 1 ? 'es' : ''} nothing for them.`,
    );
  return lines.length > 0 ? lines.join(' ') : null;
}

// -- what the member asked for last, kept in this browser ------------------------

const STORAGE_KEY = 'ed-finder.plan-propose.v1';
const KEPT_SYSTEMS = 50;

export interface Remembered {
  /** The markets asked for, and whether they are part of the request. */
  asks: Ask[];
  markets: boolean;
  goals: Goal[];
  switches: ChosenSwitches;
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** What is kept: one entry for each system, the one asked about last at
 * the end. A list, because an object would put short system ids in number
 * order. */
function readAll(): { system: string; kept: Record<string, unknown> }[] {
  try {
    const found: unknown = JSON.parse(
      storage()?.getItem(STORAGE_KEY) ?? 'null',
    );
    return (Array.isArray(found) ? found : []).flatMap((entry: unknown) => {
      const item =
        entry !== null && typeof entry === 'object'
          ? (entry as Record<string, unknown>)
          : {};
      return typeof item.system === 'string'
        ? [{ system: item.system, kept: item }]
        : [];
    });
  } catch {
    return [];
  }
}

function asAsk(value: unknown): Ask | null {
  if (value === null || typeof value !== 'object') return null;
  const { body_ref, first, second, ground } = value as Record<string, unknown>;
  return typeof body_ref === 'string' &&
    typeof first === 'string' &&
    typeof second === 'string'
    ? { body_ref, first, second, ...(ground === true ? { ground } : {}) }
    : null;
}

function asGoal(value: unknown): Goal | null {
  if (value === null || typeof value !== 'object') return null;
  const { stat, at_least } = value as Record<string, unknown>;
  return STAT_ROWS.some(([key]) => key === stat) &&
    (at_least === null ||
      (typeof at_least === 'number' && Number.isFinite(at_least)))
    ? { stat: stat as StatName, at_least }
    : null;
}

/** What was asked for this system last on this browser; nothing kept, or
 * anything that is not right, gives an empty request. */
export function remembered(systemId: string): Remembered {
  const kept = readAll().find((entry) => entry.system === systemId)?.kept ?? {};
  const asks = (Array.isArray(kept.asks) ? kept.asks : []).flatMap(
    (item) => asAsk(item) ?? [],
  );
  const goals = (Array.isArray(kept.goals) ? kept.goals : []).flatMap(
    (item) => asGoal(item) ?? [],
  );
  const given =
    kept.switches !== null && typeof kept.switches === 'object'
      ? (kept.switches as Record<string, unknown>)
      : {};
  // Before there were stats to ask for, all three switches were kept, set or
  // not: one that was as it starts was not chosen.
  const older = !('goals' in kept);
  const flag = (name: keyof ProposeSwitches): boolean | null =>
    typeof given[name] === 'boolean' &&
    !(older && given[name] === DEFAULT_SWITCHES[name])
      ? (given[name] as boolean)
      : null;
  return {
    asks: asks.length ? asks : [emptyAsk()],
    markets:
      typeof kept.markets === 'boolean' ? kept.markets : asks.some(isStarted),
    goals: goals.filter(
      (goal, index) =>
        goals.findIndex((other) => other.stat === goal.stat) === index,
    ),
    switches: {
      fill: flag('fill'),
      keepPlanned: flag('keepPlanned'),
      usePredicted: flag('usePredicted'),
      // Never remembered: it takes a tick each time.
      mayDemolish: null,
    },
  };
}

function isStarted(ask: Ask): boolean {
  return ask.body_ref !== '' || ask.first !== '' || ask.second !== '';
}

/** Keep what was asked for this system; where nothing is asked and no switch
 * is set, keep nothing for it, so that only looking at a system does not push
 * another's request out. A browser that cannot keep it is no fault: the page
 * then starts afresh next time. */
export function remember(systemId: string, value: Remembered): void {
  try {
    const others = readAll()
      .filter((entry) => entry.system !== systemId)
      .map((entry) => entry.kept);
    const worthKeeping =
      value.asks.some(isStarted) ||
      value.goals.length > 0 ||
      Object.values(value.switches).some((chosen) => chosen !== null);
    storage()?.setItem(
      STORAGE_KEY,
      JSON.stringify(
        (worthKeeping
          ? [...others, { system: systemId, ...value }]
          : others
        ).slice(-KEPT_SYSTEMS),
      ),
    );
  } catch {
    // Full or forbidden storage.
  }
}
