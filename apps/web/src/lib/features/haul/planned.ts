// Builds that are only planned, on the Haul page (step 12 of Haul's design):
// the steps of the member's plans, in this browser from their account, with
// what each takes by the sheet Plan counts its cargo from. An estimate: a real
// site asks a little more or less. As soon as the member has docked at the
// site and said which step it is (or the two have one name), the step is gone
// from here and the game's own list stands in its place.
//
// EDMC's tracker counts the ones that are ticked too. The site works them out
// for it (apps/api/src/edfinder_api/haul/planned.py), and one file of cases
// (__fixtures__/planned-steps.json) holds the two to the same steps and sums.
import type {
  HaulBuild,
  HaulCarrier,
  HaulGood,
  HaulSite,
  HaulTable,
  PlanCargoFiguresV1,
  PlanFacilityV1,
} from '$lib/api/client';
import { facilityName } from '$lib/features/plan/facility-names';
import { planStep, type JoinedSites } from '$lib/features/plan/haul-sites';
import {
  findPlannerProject,
  recordToPlanner,
  type PlannerSite,
} from '$lib/features/plan/model';
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import {
  newestGroup,
  togetherTable,
  tripsAtHold,
  type SystemGroup,
} from './haul';

/** A step of a plan that has not been started. */
export interface PlannedStep {
  /** The step's own id in the plan. */
  id: string;
  /** Its place in the plan, from 1. */
  number: number;
  /** What it is called: "Refinery hub". */
  label: string;
  facility: string;
  /** The body it is on, by the plan's reference; null when on none yet. */
  body: string | null;
}

/** A planned step as a build, so that everything that takes a build takes it
 * too. Its market number is below zero: it is this page's own, and is never
 * sent to the site. */
export type PlannedBuild = HaulBuild & { planned: PlannedStep };

/** One system's plan, with the steps still to be started. */
export interface SystemPlan {
  key: string;
  name: string | null;
  planned: PlannedBuild[];
}

/** A system on the page: its real builds, and the ones only planned. */
export type HaulGroup = SystemGroup & { planned: PlannedBuild[] };

const numbers = new Map<string, number>();
/** The page's own number for a step: the same while the page is open. */
function numberOf(stepId: string): number {
  const known = numbers.get(stepId);
  if (known !== undefined) return known;
  const next = -1 - numbers.size;
  numbers.set(stepId, next);
  return next;
}

/** What each carrier holds, and all of them together; null while no carrier
 * is counted. */
type Aboard = readonly Pick<HaulCarrier, 'carrier_id' | 'goods'>[] | null;

/** What a facility takes, as a build's table: nothing delivered yet, and what
 * is on the member's carriers taken off, as the site does for a real build. */
export function estimateTable(
  amounts: Readonly<Record<string, number>>,
  names: Readonly<Record<string, string>>,
  aboard: Aboard,
): HaulTable {
  return togetherTable([
    {
      needs: {
        goods: Object.entries(amounts).map(([symbol, amount]): HaulGood => {
          const held = (aboard ?? []).map((carrier): [string, number] => [
            carrier.carrier_id,
            carrier.goods?.[symbol] ?? 0,
          ]);
          return {
            symbol,
            name: names[symbol] ?? null,
            required: amount,
            provided: 0,
            left: amount,
            carrier:
              aboard && held.reduce((sum, [, tonnes]) => sum + tonnes, 0),
            to_buy: amount,
            by_carrier: Object.fromEntries(held),
          };
        }),
        left_t: 0,
        to_buy_t: 0,
      },
    },
  ]);
}

/** What a step is called: the member's own name for it, or what it is:
 * "Refinery hub". */
export function stepLabel(
  step: Pick<PlannerSite, 'name' | 'facility_id'>,
  facilities: readonly PlanFacilityV1[],
): string {
  const facility = facilities.find(({ id }) => id === step.facility_id);
  return (
    step.name ||
    (facility ? facilityName(facility, facilities) : step.facility_id)
  );
}

/** A plan's name for its system; null when it has only the number. */
export function savedName(project: ColonyProjectRecord): string | null {
  const name = project.system_name;
  return typeof name === 'string' && name && !/^System \d+$/u.test(name)
    ? name
    : null;
}

/** The member's plans, the one changed last first, each with its steps that
 * have not been started: still "planned", and no real site of the member's.
 * A plan's first step is the system's first port, which takes more. */
export function systemPlans(
  projects: Readonly<Record<string, ColonyProjectRecord>>,
  sites: readonly Pick<HaulSite, 'market_id' | 'site_name' | 'system_id64'>[],
  joined: JoinedSites,
  facilities: readonly PlanFacilityV1[],
  cargo: PlanCargoFiguresV1,
  aboard: Aboard,
): SystemPlan[] {
  const systems = [
    ...new Set(Object.values(projects).map((one) => one.system_id64)),
  ];
  const found = systems.flatMap((system) => {
    const project = findPlannerProject(projects, system);
    if (!project) return [];
    const steps = recordToPlanner(project).sites;
    if (steps.length === 0) return [];
    const name = savedName(project);
    const started = new Set(
      sites
        .filter((site) => site.system_id64 === system)
        .map((site) => planStep(site, steps, joined)),
    );
    const planned = steps.flatMap((step, index): PlannedBuild[] => {
      const figures = cargo.facilities[step.facility_id];
      if (step.status !== 'planned' || started.has(index) || !figures)
        return [];
      const label = stepLabel(step, facilities);
      return [
        {
          market_id: numberOf(step.site_id),
          read_at: '',
          system_id64: system,
          system_name: name,
          site_name: `Step ${index + 1}: ${label}`,
          site_type: 'Planned, an estimate',
          progress: 0,
          needs: estimateTable(
            (index === 0 && figures.first_port) || figures.goods,
            cargo.goods,
            aboard,
          ),
          planned: {
            id: step.site_id,
            number: index + 1,
            label,
            facility: step.facility_id,
            body: step.body_ref,
          },
        },
      ];
    });
    const changed = Date.parse(String(project.updated_at ?? ''));
    return [
      {
        key: system,
        name,
        planned,
        changed: Number.isNaN(changed) ? 0 : changed,
      },
    ];
  });
  return found
    .sort((a, b) => b.changed - a.changed)
    .map(({ key, name, planned }) => ({ key, name, planned }));
}

/** The systems of the page: those with real builds as they come, each with
 * what is planned there, then the ones with nothing but plans. The system the
 * address asks for is always there, so that a link to a system with no builds
 * says so and does not open another. */
export function withPlans(
  groups: readonly SystemGroup[],
  plans: readonly SystemPlan[],
  asked: Readonly<{ key: string; name: string }> | null,
): HaulGroup[] {
  const plan = new Map(plans.map((one) => [one.key, one]));
  const real = new Set(groups.map((group) => group.key));
  const found: HaulGroup[] = [
    ...groups.map((group) => ({
      ...group,
      planned: plan.get(group.key)?.planned ?? [],
    })),
    ...plans
      .filter(({ key, planned }) => !real.has(key) && planned.length > 0)
      .map(({ key, name, planned }) => ({
        key,
        name: name ?? `System ${key}`,
        builds: [],
        planned,
      })),
  ];
  if (asked && !found.some((group) => group.key === asked.key))
    found.push({ ...asked, builds: [], planned: [] });
  return found;
}

/** The system to open on when none is asked for: the one docked at last, or
 * with no real build at all, the plan changed last. */
export function firstGroup(groups: readonly HaulGroup[]): HaulGroup | null {
  const real = newestGroup(groups.filter((group) => group.builds.length > 0));
  return groups.find((group) => group.key === real?.key) ?? groups[0] ?? null;
}

/** The builds being counted, with the planned ones ticked added to the
 * site's own total. What is on the carriers is still counted once. */
export function withPlanned(
  table: HaulTable,
  planned: readonly PlannedBuild[],
  hold: number | null | undefined,
): HaulTable {
  if (planned.length === 0) return table;
  const sum = togetherTable([{ needs: table }, ...planned]);
  // A good that every real site has all of, and a planned one asks for: what
  // was delivered of it still counts towards how far along it all is.
  const asked = new Map(sum.goods.map((good) => [good.symbol, good]));
  const delivered = table.delivered?.filter((good) => {
    const also = asked.get(good.symbol);
    if (!also) return true;
    also.required += good.required;
    also.provided += good.provided;
    return false;
  });
  return {
    ...sum,
    trips: hold ? tripsAtHold(sum.left_t, hold) : null,
    ...(delivered ? { delivered } : {}),
  };
}

/** Whether what is aboard has been taken off more than once: each of these has
 * it taken off by itself, and together they want more of a good than the
 * carriers hold. */
export function aboardCountsTwice(
  tables: readonly Pick<HaulBuild, 'needs'>[],
): boolean {
  const used = new Map<string, number>();
  return tables.some(({ needs }) =>
    needs.goods.some((good) => {
      const taken = (used.get(good.symbol) ?? 0) + good.left - good.to_buy;
      used.set(good.symbol, taken);
      return taken > (good.carrier ?? 0);
    }),
  );
}

/** Whether all a step takes is on the member's carriers. */
export function allAboard({ needs }: Pick<HaulBuild, 'needs'>): boolean {
  return needs.left_t > 0 && needs.to_buy_t === 0;
}

export function isPlanned(build: HaulBuild): build is PlannedBuild {
  return 'planned' in build;
}

const TICKS_KEY = 'edfinder.haul.planned';

/** The planned steps ticked in this browser, by the steps' ids, until the
 * member's account has them (build-marks.ts). None is ticked until they do. */
export function loadTicks(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): string[] {
  try {
    const found: unknown = JSON.parse(storage?.getItem(TICKS_KEY) ?? '[]');
    return Array.isArray(found)
      ? found.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

export function saveTicks(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  ticks: readonly string[],
): void {
  try {
    storage?.setItem(TICKS_KEY, JSON.stringify(ticks));
  } catch {
    // Private windows and full storage: the ticks last until the page closes.
  }
}
