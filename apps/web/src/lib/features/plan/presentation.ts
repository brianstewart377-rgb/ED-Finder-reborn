import type { PlanFacilityV1, PlanStepV1 } from '$lib/api';

/**
 * The words the Plan page uses for the same thing wherever it shows it, so
 * that one thing is never called two names. A site's status is said with
 * STATUS_LABELS (site-card.ts), a facility with facilityName
 * (facility-names.ts) and an economy with economyWords
 * (economy-presentation.ts).
 */
export const PLAN_WORDS = {
  // The two views of the whole page: the finished builds, or every build.
  now: 'Built so far',
  afterThePlan: 'Whole plan built',
  removeBuild: 'Remove build',
  close: 'Close',
} as const;

export const resultLabel: Record<PlanStepV1['result'], string> = {
  OK: 'OK',
  BLOCKED: 'Blocked',
  NEEDS_INFO: 'Needs info',
  COUNTED: 'Counted',
  IGNORED: 'Ignored',
};

/**
 * The plan engine counts every finished site and every one being built, and
 * ignores every demolished one, and a row already says Finished, Being built
 * or Demolished. Saying Counted or Ignored as well would be the same thing
 * twice, on most of the rows.
 */
export function restatesStatus(
  status: string,
  result: PlanStepV1['result'],
): boolean {
  return (
    ((status === 'complete' || status === 'building') &&
      result === 'COUNTED') ||
    (status === 'demolished' && result === 'IGNORED')
  );
}

export type Tier = 2 | 3;

/** "Needs 1 more Tier 2 point": a step short of points, said one way everywhere. */
export function needsMorePoints(count: number, tier: Tier): string {
  return `Needs ${count} more Tier ${tier} point${count === 1 ? '' : 's'}`;
}

/** How many points of a tier a blocked step is short, when that is what blocks it. */
export function pointsShort(step: PlanStepV1, tier: Tier): number | null {
  if (
    step.result !== 'BLOCKED' ||
    !step.reasons.includes(tier === 2 ? 'INSUFFICIENT_T2' : 'INSUFFICIENT_T3')
  )
    return null;
  return tier === 2
    ? step.cost_t2 - step.t2_before
    : step.cost_t3 - step.t3_before;
}

/**
 * What a step being built will earn once it is finished. The plan check
 * gives such a step no points of its own yet, but counts them in "After the
 * plan" before the planned steps (cpe/budget.py), so the page shows them
 * beside the step, marked as to come. The figures are the catalogue's.
 * Nothing for any other step, or one that will earn nothing.
 */
export function earnsWhenFinished(
  step: PlanStepV1,
  facility: PlanFacilityV1 | undefined,
): { t2: number; t3: number } | null {
  if (step.status !== 'building' || !facility) return null;
  const t2 = facility.yellow_cp_generated;
  const t3 = facility.green_cp_generated;
  return t2 > 0 || t3 > 0 ? { t2, t3 } : null;
}

/** "+1 T3 when finished", "+1 T2 · +2 T3 when finished". */
export function whenFinishedWords(points: { t2: number; t3: number }): string {
  return `${[
    points.t2 ? `+${points.t2} T2` : '',
    points.t3 ? `+${points.t3} T3` : '',
  ]
    .filter(Boolean)
    .join(' · ')} when finished`;
}

/** "1st", "2nd", "11th", "23rd". */
export function ordinal(count: number): string {
  const suffix =
    count % 100 >= 11 && count % 100 <= 13
      ? 'th'
      : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[
          count % 10
        ] ?? 'th');
  return `${count}${suffix}`;
}

/** What a port's number in the plan's count of big ports means. */
export const PORT_NUMBER_TITLE =
  "Tier 2 and Tier 3 ports after the Primary Port are counted in order. The 1st and 2nd cost the catalogue's price; each one after that costs more.";

/** "Port number for pricing: 1st". */
export function portNumberWords(number: number): string {
  return `Port number for pricing: ${ordinal(number)}`;
}

export const reasonLabels: Readonly<Record<string, string>> = {
  INSUFFICIENT_T2: 'Needs more Tier 2 points.',
  INSUFFICIENT_T3: 'Needs more Tier 3 points.',
  PREREQUISITE_MISSING:
    'A required facility must be completed earlier in the build order.',
  NOT_PLACED: 'Choose a body or belt for this build.',
  SLOTS_UNKNOWN: 'Enter the available slot count for this location.',
  NO_FREE_SLOT: 'No slot of the required kind is free at this location.',
  NOT_LANDABLE: 'This surface facility needs a landable body.',
  LANDABLE_UNKNOWN: 'It is not yet known whether this body is landable.',
  NOT_RINGED: 'This facility needs a location with rings or an asteroid belt.',
  RINGED_UNKNOWN: 'It is not yet known whether this location has rings.',
  BELT_ASTEROID_BASE_ONLY:
    "A star's asteroid belt only takes an asteroid base.",
};

export function previewReasonLabel(reason: string): string {
  return Object.hasOwn(reasonLabels, reason) ? reasonLabels[reason] : reason;
}

/**
 * A step's reason in words. A step short of points says by how many, as
 * the build order does: "Needs 1 more Tier 2 point."
 */
export function stepReasonLabel(step: PlanStepV1, reason: string): string {
  const tier =
    reason === 'INSUFFICIENT_T2' ? 2 : reason === 'INSUFFICIENT_T3' ? 3 : null;
  const short = tier === null ? null : pointsShort(step, tier);
  return tier !== null && short !== null && short > 0
    ? `${needsMorePoints(short, tier)}.`
    : previewReasonLabel(reason);
}
