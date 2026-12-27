// "Put in a buildable order": moves planned steps so that each one can be
// paid for, and has the facility it needs, when its turn comes. Every answer
// comes from Plan's own check (the engine): this only reads which steps it
// blocked and why, and moves planned steps with moveSiteTo, one at a time,
// asking the engine again after each move. The points and the prerequisites
// are the engine's rules (cpe/budget.py, cpe/checks.py) and the catalogue's
// figures; none of them is worked out here.
import { ApiError, type PlanEvaluationV1, type PlanFacilityV1 } from '$lib/api';
import type { PlanStepV1 } from '$lib/api';
import {
  moveSiteTo,
  plannedPlaces,
  type PlannerModel,
  type PlannerSite,
} from './model';
import { pointsShort, type Tier } from './presentation';

/** The reasons a blocked step gives that its place in the order can cure. */
export const ORDER_REASONS = [
  'INSUFFICIENT_T2',
  'INSUFFICIENT_T3',
  'PREREQUISITE_MISSING',
] as const;
export type OrderReason = (typeof ORDER_REASONS)[number];

/** What the check says is not known (cpe/checks.py). It blocks nothing, and
 * stands beside the reasons of a step that is blocked for something else. */
const NOT_KNOWN: readonly string[] = [
  'NOT_PLACED',
  'SLOTS_UNKNOWN',
  'LANDABLE_UNKNOWN',
  'RINGED_UNKNOWN',
];

/** Asks Plan's check about a plan: the engine's answer, or a thrown error. */
export type CheckPlan = (
  model: PlannerModel,
  signal?: AbortSignal,
) => Promise<PlanEvaluationV1>;

export interface AutoOrderProgress {
  /** Answers had so far. */
  checks: number;
  /** Moves made so far. */
  moves: number;
  /** Seconds the server asked to wait before the next check; 0 when not waiting. */
  waiting: number;
}

/** A planned step the engine blocked for a reason the order can cure. */
export interface OrderBlocked {
  site: PlannerSite;
  /** Its place in the plan, from 0. */
  index: number;
  reasons: OrderReason[];
}

/** Why the first such step could not be cured. */
export interface Stuck {
  siteId: string;
  reason: OrderReason;
  /** For points: how many more it needs, and how many all the later
   * planned steps earn that the order can put before it, by the catalogue. */
  short?: number;
  later?: number;
  /** For a prerequisite: the facilities, by catalogue id, any one of which
   * it needs before it, and none of which is a later planned step. */
  needs?: string[];
}

export interface AutoOrderResult {
  /** The plan in its new order; the very plan it was given when nothing moved. */
  model: PlannerModel;
  /** The engine's answer for that plan. */
  evaluation: PlanEvaluationV1;
  checks: number;
  moves: number;
  /** Each step that moved, once, in the order it first moved. */
  moved: string[];
  /** done: nothing is blocked for those reasons; stuck: no later step can
   * cure the first that is; limit: the safety limit on checks was reached. */
  stop: 'done' | 'stuck' | 'limit';
  stuck: Stuck | null;
  /** What is still blocked for those reasons, in plan order. */
  stillBlocked: OrderBlocked[];
}

/** How many times one check waits for the server before giving up. */
const MOST_WAITS = 5;

/** The planned steps the engine blocked for a reason the order can cure. */
export function orderBlocked(
  model: PlannerModel,
  evaluation: PlanEvaluationV1,
): OrderBlocked[] {
  const steps = new Map(evaluation.steps.map((step) => [step.site_id, step]));
  return model.sites.flatMap((site, index) => {
    const step = steps.get(site.site_id);
    if (site.status !== 'planned' || step?.result !== 'BLOCKED') return [];
    const reasons = ORDER_REASONS.filter((reason) =>
      step.reasons.includes(reason),
    );
    return reasons.length ? [{ site, index, reasons }] : [];
  });
}

/** The safety limit: twice as many checks as there are planned steps. */
export function checkLimit(model: PlannerModel): number {
  return Math.max(2, 2 * plannedPlaces(model).length);
}

function earns(facility: PlanFacilityV1 | undefined, tier: Tier): number {
  if (!facility) return 0;
  return tier === 2
    ? facility.yellow_cp_generated
    : facility.green_cp_generated;
}

/**
 * The later planned step to move in front of `blocked`, or why there is none.
 * Only a step that is not blocked, or is blocked for nothing but reasons the
 * order can cure: such a one is then worked on in its turn. For points: one
 * that earns that tier by the catalogue; the first that is not blocked, else
 * the first that is not short of the same points, else the first. For a
 * prerequisite: one whose facility is one the step still needs; the first
 * that is not blocked, else the first.
 */
function cureFor(
  model: PlannerModel,
  evaluation: PlanEvaluationV1,
  catalogue: ReadonlyMap<string, PlanFacilityV1>,
  blocked: OrderBlocked,
): PlannerSite | Stuck {
  const steps = new Map(evaluation.steps.map((step) => [step.site_id, step]));
  const own = steps.get(blocked.site.site_id) as PlanStepV1;
  // Nothing goes before the Primary Port.
  const later = model.sites.filter(
    (site, index) =>
      blocked.index > 0 && index > blocked.index && site.status === 'planned',
  );
  const notBlocked = (site: PlannerSite) =>
    steps.get(site.site_id)?.result !== 'BLOCKED';
  const reasonsOf = (site: PlannerSite): readonly string[] =>
    steps.get(site.site_id)?.reasons ?? [];
  const curable = (site: PlannerSite) =>
    notBlocked(site) ||
    reasonsOf(site).every(
      (reason) =>
        (ORDER_REASONS as readonly string[]).includes(reason) ||
        NOT_KNOWN.includes(reason),
    );
  const cures: PlannerSite[] = [];
  for (const reason of blocked.reasons) {
    const stuck = { siteId: blocked.site.site_id, reason };
    if (reason === 'PREREQUISITE_MISSING') {
      // What the engine has in place before the step: everything it counted
      // (finished and being built), and the planned steps above it that it
      // did not block.
      const present = new Set(
        model.sites.flatMap((site, index) => {
          const result = steps.get(site.site_id)?.result;
          return result === 'COUNTED' ||
            (index < blocked.index &&
              site.status === 'planned' &&
              (result === 'OK' || result === 'NEEDS_INFO'))
            ? [site.facility_id]
            : [];
        }),
      );
      const missing = (
        catalogue.get(blocked.site.facility_id)?.prerequisites ?? []
      ).filter((group) => !group.some((id) => present.has(id)));
      const needs = [...new Set(missing.flat())];
      const fits = later.filter((site) => needs.includes(site.facility_id));
      const cure = fits.find(notBlocked) ?? fits.find(curable);
      if (!cure) return { ...stuck, needs };
      cures.push(cure);
    } else {
      const tier: Tier = reason === 'INSUFFICIENT_T2' ? 2 : 3;
      const earners = later.filter(
        (site) =>
          earns(catalogue.get(site.facility_id), tier) > 0 && curable(site),
      );
      const short = pointsShort(own, tier) ?? 0;
      const total = earners.reduce(
        (sum, site) => sum + earns(catalogue.get(site.facility_id), tier),
        0,
      );
      // Even all of them moved up front would not pay for it.
      if (!earners.length || total < short)
        return { ...stuck, short, later: total };
      cures.push(
        earners.find(notBlocked) ??
          earners.find((site) => !reasonsOf(site).includes(reason)) ??
          earners[0],
      );
    }
  }
  return cures[0];
}

function retryAfter(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  const seconds = (error as ApiError & { retryAfterSeconds?: unknown })
    .retryAfterSeconds;
  return typeof seconds === 'number' && seconds > 0 ? seconds : 10;
}

function pause(seconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, seconds * 1000);
    function stop() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Checks the plan; takes the first planned step blocked for points or a
 * missing prerequisite; moves the first later planned step that cures it to
 * just before it; and checks again, until nothing is blocked for those
 * reasons, no later step can cure the first that is, or `limit` checks have
 * been made. Only planned steps move, never the Primary Port, and nothing
 * but the order changes. Throws when a check fails (or `signal` aborts);
 * when the server asks for a pause (429), it waits and asks again.
 */
export async function autoOrder(
  start: PlannerModel,
  facilities: readonly PlanFacilityV1[],
  check: CheckPlan,
  options: {
    signal?: AbortSignal;
    limit?: number;
    onprogress?: (progress: AutoOrderProgress) => void;
    wait?: (seconds: number, signal?: AbortSignal) => Promise<void>;
  } = {},
): Promise<AutoOrderResult> {
  const { signal, onprogress, wait = pause } = options;
  const limit = options.limit ?? checkLimit(start);
  const catalogue = new Map(facilities.map((item) => [item.id, item]));
  let model = start;
  let checks = 0;
  let moves = 0;
  const moved: string[] = [];

  async function checked(): Promise<PlanEvaluationV1> {
    for (let waits = 0; ; waits++) {
      signal?.throwIfAborted();
      try {
        const answer = await check(model, signal);
        checks++;
        return answer;
      } catch (error) {
        const seconds = retryAfter(error);
        if (seconds === null || waits >= MOST_WAITS || signal?.aborted)
          throw error;
        onprogress?.({ checks, moves, waiting: seconds });
        await wait(seconds, signal);
      }
    }
  }

  for (;;) {
    const evaluation = await checked();
    signal?.throwIfAborted();
    onprogress?.({ checks, moves, waiting: 0 });
    const blocked = orderBlocked(model, evaluation);
    const finish = (
      stop: AutoOrderResult['stop'],
      stuck: Stuck | null = null,
    ): AutoOrderResult => ({
      model,
      evaluation,
      checks,
      moves,
      moved,
      stop,
      stuck,
      stillBlocked: blocked,
    });
    if (!blocked.length) return finish('done');
    const first = blocked[0];
    const cure = cureFor(model, evaluation, catalogue, first);
    if (!('site_id' in cure)) return finish('stuck', cure);
    if (checks >= limit) return finish('limit');
    model = moveSiteTo(model, cure.site_id, first.index);
    moves++;
    if (!moved.includes(cure.site_id)) moved.push(cure.site_id);
    onprogress?.({ checks, moves, waiting: 0 });
  }
}

/** How a step is named in the words: "Step 31 Dodecahedron". */
export interface AutoOrderNames {
  /** The step's own name, or its facility's: "Dodecahedron". */
  site: (site: PlannerSite) => string;
  /** A facility by its catalogue id: "Satellite". */
  facility: (id: string) => string;
}

/** "A, B or C". */
function either(names: string[]): string {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/** Why a step is still blocked, after the dash. */
function whyStuck(stuck: Stuck, names: AutoOrderNames): string {
  if (stuck.reason === 'PREREQUISITE_MISSING') {
    const needs = [...new Set((stuck.needs ?? []).map(names.facility))];
    return needs.length
      ? `no later step is the ${either(needs)} it needs first`
      : 'no later step is the facility it needs first';
  }
  const tier = stuck.reason === 'INSUFFICIENT_T2' ? 2 : 3;
  return stuck.later
    ? `it needs ${stuck.short} more Tier ${tier} point${stuck.short === 1 ? '' : 's'}, and the later steps earn only ${stuck.later}`
    : `no later step earns Tier ${tier} points`;
}

function stillWhy(blocked: OrderBlocked): string {
  return blocked.reasons
    .map((reason) =>
      reason === 'PREREQUISITE_MISSING'
        ? 'needs a facility built before it'
        : `needs more Tier ${reason === 'INSUFFICIENT_T2' ? 2 : 3} points`,
    )
    .join(' and ');
}

const steps = (count: number) => `${count} ${count === 1 ? 'step' : 'steps'}`;

/**
 * The account, in words: "Moved 4 steps. Still blocked: Step 31
 * Dodecahedron (no later step earns Tier 3 points)."
 */
export function autoOrderWords(
  result: AutoOrderResult,
  names: AutoOrderNames,
): string {
  const step = (site: PlannerSite) =>
    `Step ${result.model.sites.indexOf(site) + 1} ${names.site(site)}`;
  const count = result.moved.length;
  if (result.stop === 'done')
    return count
      ? `Moved ${steps(count)}. No planned build is now short of points or waiting for a facility it needs.`
      : 'Nothing needed moving: no planned build is short of points or waiting for a facility it needs.';
  const [first, ...rest] = result.stillBlocked;
  const more = rest.length
    ? ` ${rest.length === 1 ? '1 more step' : `${rest.length} more steps`} further down ${rest.length === 1 ? 'is' : 'are'} also blocked.`
    : '';
  if (result.stop === 'stuck' && result.stuck)
    return `${count ? `Moved ${steps(count)}.` : 'Nothing could be moved.'} Still blocked: ${step(first.site)} (${whyStuck(result.stuck, names)}).${more}`;
  return `${count ? `Moved ${steps(count)}, then` : 'Nothing was moved:'} stopped after ${result.checks} checks. Still blocked: ${step(first.site)} (${stillWhy(first)}).${more}`;
}
