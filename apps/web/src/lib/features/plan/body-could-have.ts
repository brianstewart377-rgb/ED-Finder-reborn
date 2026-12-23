// "What could this body have?": the choices Plan's solver found for one body
// (POST /api/v1/plan/body), in words. Every figure is the solver's; nothing
// here works anything out.
import type {
  PlanBodyChoicesV1,
  PlanBodyChoiceV1,
  PlanFacilityV1,
} from '$lib/api/client';
import { ApiError } from '@ed-finder/api-client/core';
import { economyWords } from './economy-presentation';
import { facilityName } from './facility-names';
import { listed, type GoodsTable } from './goods';

/** How the card asks, and takes a choice. */
export interface CouldHave {
  /** The plan as it is now: an answer is for one plan only. */
  planKey: string;
  /** Whether the plan has its first port, which every other build needs. */
  started: boolean;
  signedIn: boolean;
  ask: (bodyRef: string, signal: AbortSignal) => Promise<PlanBodyChoicesV1>;
  /** Adds a choice's builds to the end of the plan, as one change. False when
   * the plan did not take them. */
  add: (choice: PlanBodyChoiceV1, label: string) => boolean;
  table: GoodsTable | null;
}

/** How many choices show before the rest fold. */
export const SHOWN = 3;

export const NONE: Readonly<
  Record<NonNullable<PlanBodyChoicesV1['why']>, string>
> = {
  no_room: 'No free slot here.',
  kept_free: 'You leave its free slots empty.',
  not_counted: 'Enter how many slots it has first.',
  nothing_better: 'Nothing here would give a port more to sell.',
};

/** "Best for Refinery and Extraction". */
export function bestFor(choice: PlanBodyChoiceV1): string {
  return `Best for ${listed(choice.best_for.map(economyWords))}`;
}

/** "1 × Industrial Outpost, 3 × Refinery hub", in the order to build. */
export function buildsLine(
  choice: PlanBodyChoiceV1,
  facilities: readonly PlanFacilityV1[],
): string {
  const counts = new Map<string, number>();
  for (const build of choice.builds) {
    const facility = facilities.find((item) => item.id === build.facility_id);
    const name = facility
      ? facilityName(facility, facilities)
      : build.facility_id;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => `${count} × ${name}`).join(', ');
}

const builds = (count: number) => (count === 1 ? '1 build' : `${count} builds`);

/** "4 builds", with what they cost and earn in points, all told. */
export function costLine(choice: PlanBodyChoiceV1): string {
  const side = (sign: 1 | -1) =>
    [
      choice.t2 * sign > 0 ? `${choice.t2 * sign} T2` : '',
      choice.t3 * sign > 0 ? `${choice.t3 * sign} T3` : '',
    ]
      .filter(Boolean)
      .join(' and ');
  return [
    builds(choice.builds.length),
    side(-1) && `costs ${side(-1)}`,
    side(1) && `earns ${side(1)}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** "Sells 25 goods" for a new port; for one that stands, what is new. */
export function sellsLine(choice: PlanBodyChoiceV1): string {
  const goods = (count: number, more = '') =>
    `${count} ${more}${count === 1 ? 'good' : 'goods'}`;
  if (choice.founds) return `Sells ${goods(choice.sells.length)}`;
  return choice.more.length
    ? `Sells ${goods(choice.more.length, 'more ')}`
    : 'Sells nothing new';
}

/** For Undo: "3 builds added at 4 a". */
export function addedLine(choice: PlanBodyChoiceV1, body: string): string {
  return `${builds(choice.builds.length)} added at ${body}`;
}

/** Why there is no answer. */
export function failedWords(cause: unknown): string {
  if (cause instanceof ApiError) {
    const body = cause.body as
      { message?: unknown; detail?: unknown } | null | undefined;
    if (cause.status === 401) return 'Sign in, and it can be worked out.';
    if (cause.status === 429)
      return 'That is too many requests in a minute. Wait a little, then try again.';
    if (cause.status === 503 && typeof body?.detail === 'string')
      return body.detail;
  }
  return 'That could not be worked out just now. Try again shortly.';
}
