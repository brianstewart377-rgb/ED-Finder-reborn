// Plan proposes builds (roadmap S5): what the page asks of the solver's
// route, and what it does with the answer. The route gives a range of
// layouts, from the cheapest that gives every port the market asked for to
// the strongest; the page shows them as the stops of a slider.
import type {
  PlanBodiesV1,
  PlanFacilityV1,
  PlanProposalV1,
  PlanProposeRequestV1,
  PlanRequestV1,
} from '$lib/api';
import { ratingEconomyLabel } from '$lib/components/system-detail-format';
import type { PlannerLocation } from './locations';
import {
  surfaceSlotPrediction,
  type PlannerModel,
  type PlannerSite,
} from './model';

/** A fleet carrier's whole capacity in tonnes: what it carries with nothing
 * else aboard. Haul does not know a member's own carrier's free space yet
 * (Haul's step 7), so carrier loads are counted at this. */
export const CARRIER_TONNES = 25_000;

/** One market asked for: the port that leads at a body (one is founded
 * where the body has none), its first economy and, if wanted, its second.
 * `first` is empty until it is chosen. */
export interface Ask {
  body_ref: string;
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
}

export const DEFAULT_SWITCHES: ProposeSwitches = {
  fill: true,
  keepPlanned: false,
  usePredicted: true,
};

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

/** What the route is sent. Asks that are not complete are left out. */
export function toProposeRequest(
  request: PlanRequestV1,
  predicted: readonly string[],
  asks: readonly Ask[],
  switches: ProposeSwitches,
): PlanProposeRequestV1 {
  return {
    plan: request,
    predicted_surface_slots: [...predicted],
    targets: asks.filter(isComplete).map((ask) => ({
      body_ref: ask.body_ref,
      first: ask.first,
      ...(ask.second ? { second: ask.second } : {}),
    })),
    fill: switches.fill,
    keep_planned: switches.keepPlanned,
    use_predicted_slots: switches.usePredicted,
  };
}

/** The plan with a proposed layout taken into it: the sites the layouts set
 * aside go, and the layout's new sites follow the rest as planned sites, in
 * the order to build them. */
export function takeProposal(
  model: PlannerModel,
  setAside: readonly string[],
  stop: PlanProposalV1,
  newId: () => string = () => crypto.randomUUID(),
): PlannerModel {
  const gone = new Set(setAside);
  return {
    ...model,
    sites: [
      ...model.sites.filter((site) => !gone.has(site.site_id)),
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

/** Whole carrier loads to move that much cargo. */
export function carrierLoads(tonnes: number): number {
  return Math.ceil(tonnes / CARRIER_TONNES);
}

/** A strength as the page shows economies: 1 is 100%. */
export function percent(strength: number): string {
  return `${Math.round(strength * 100).toLocaleString('en')}%`;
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
  const total = stop.new_sites.length;
  const weakOnly = stop.links?.weak_only ?? 0;
  const none = stop.links?.none ?? 0;
  const lines: string[] = [];
  if (weakOnly > 0)
    lines.push(
      `Builds that add to the ports you asked about only by weak links: ${weakOnly} of ${total} (a weak link is 5%, whatever is built).`,
    );
  if (none > 0)
    lines.push(
      `Builds that add nothing to the ports you asked about: ${none} of ${total}.`,
    );
  return lines.length > 0 ? lines.join(' ') : null;
}

// -- what the member asked for last, kept in this browser ------------------------

const STORAGE_KEY = 'ed-finder.plan-propose.v1';
const KEPT_SYSTEMS = 50;

export interface Remembered {
  asks: Ask[];
  switches: ProposeSwitches;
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
  const { body_ref, first, second } = value as Record<string, unknown>;
  return typeof body_ref === 'string' &&
    typeof first === 'string' &&
    typeof second === 'string'
    ? { body_ref, first, second }
    : null;
}

/** What was asked for this system last on this browser; nothing kept, or
 * anything that is not right, gives one empty ask and the usual switches. */
export function remembered(systemId: string): Remembered {
  const kept = readAll().find((entry) => entry.system === systemId)?.kept ?? {};
  const asks = (Array.isArray(kept.asks) ? kept.asks : []).flatMap(
    (item) => asAsk(item) ?? [],
  );
  const given =
    kept.switches !== null && typeof kept.switches === 'object'
      ? (kept.switches as Record<string, unknown>)
      : {};
  const flag = (name: keyof ProposeSwitches): boolean =>
    typeof given[name] === 'boolean'
      ? (given[name] as boolean)
      : DEFAULT_SWITCHES[name];
  return {
    asks: asks.length ? asks : [emptyAsk()],
    switches: {
      fill: flag('fill'),
      keepPlanned: flag('keepPlanned'),
      usePredicted: flag('usePredicted'),
    },
  };
}

/** Keep what was asked for this system; where nothing is asked and the
 * switches are the usual ones, keep nothing for it, so that only looking at
 * a system does not push another's markets out. A browser that cannot keep
 * it is no fault: the page then starts from the usual next time. */
export function remember(systemId: string, value: Remembered): void {
  try {
    const others = readAll()
      .filter((entry) => entry.system !== systemId)
      .map((entry) => entry.kept);
    const worthKeeping =
      value.asks.some((ask) => ask.body_ref || ask.first || ask.second) ||
      (Object.keys(DEFAULT_SWITCHES) as (keyof ProposeSwitches)[]).some(
        (name) => value.switches[name] !== DEFAULT_SWITCHES[name],
      );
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
