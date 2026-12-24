// What the front page says to a member: which of their builds is in hand, what
// it needs most, and whether there is anything to say at all. Every figure is
// one the site already gives; nothing is asked for here.
import type {
  ExobiologyHolding,
  ExobiologyMySamples,
  HaulAnswer,
  HaulBuild,
  HaulClaim,
  HaulGood,
} from '$lib/api/client';
import { credits } from '$lib/features/exobiology/my-samples';
import {
  countedIds,
  isForgotten,
  isHauler,
  isStale,
  tripsAtHold,
  whoseHold,
  type CountChoices,
} from '$lib/features/haul/haul';
import { findPlannerProject, recordToPlanner } from '$lib/features/plan/model';
import type { ColonyProjectRecord } from '$lib/persistence/storage';

/** The build the member docked at last, of those that count in Haul: what
 * they unticked there, or an installation they have not been at for a
 * fortnight, is not in hand. */
export function buildInHand(
  builds: readonly HaulBuild[],
  choices: CountChoices,
  now: Date,
): HaulBuild | null {
  const counted = new Set(countedIds(builds, choices, now));
  return builds
    .filter((build) => counted.has(build.market_id))
    .reduce<HaulBuild | null>(
      (best, build) =>
        !best || Date.parse(build.read_at) > Date.parse(best.read_at)
          ? build
          : best,
      null,
    );
}

/** What was being built when the member went away, and no longer counts by
 * itself. */
export interface LeftOff {
  builds: HaulBuild[];
  /** When they were last read. */
  at: string;
  left_t: number;
}

/** "Where you left off": after more than a fortnight in which no build was read,
 * the ones of the member's last fortnight that have dropped out of Haul's sum
 * since. One they have ticked or unticked themselves is not asked about, nor a
 * first port whose claim has run out meanwhile: nobody can go on with that. */
export function leftOff(
  builds: readonly HaulBuild[],
  choices: CountChoices,
  now: Date,
): LeftOff | null {
  const newest = builds.reduce<HaulBuild | null>(
    (best, build) =>
      !best || Date.parse(build.read_at) > Date.parse(best.read_at)
        ? build
        : best,
    null,
  );
  if (!newest || !isStale(newest.read_at, now)) return null;
  const last = new Date(newest.read_at);
  const left = builds
    .filter(
      (build) =>
        choices[String(build.market_id)] === undefined &&
        !build.claim_over &&
        isForgotten(build, now) &&
        !isStale(build.read_at, last),
    )
    .sort((a, b) => Date.parse(b.read_at) - Date.parse(a.read_at));
  return left.length === 0
    ? null
    : {
        builds: left,
        at: left[0].read_at,
        left_t: left.reduce((sum, { needs }) => sum + needs.left_t, 0),
      };
}

/** Between a claim and the first docking at its site: the first port, when it is
 * planned, by its step's id in the plan. A plan's first step is that port. */
export function plannedFirstPort(
  plans: Readonly<Record<string, ColonyProjectRecord>>,
  claim: HaulClaim,
): string | null {
  if (claim.first_port !== 'waiting') return null;
  const plan = findPlannerProject(plans, claim.system_id64);
  const [first] = plan ? recordToPlanner(plan).sites : [];
  return first?.status === 'planned' ? first.site_id : null;
}

/** The three goods to see to first: what is still to buy, or, once the
 * carriers hold all of it, what is still to deliver. */
export function mostNeeded(build: HaulBuild): {
  what: 'Still to buy' | 'Still to deliver';
  goods: { good: HaulGood; tonnes: number }[];
} {
  const buying = build.needs.goods.some((good) => good.to_buy > 0);
  const tonnes = (good: HaulGood) => (buying ? good.to_buy : good.left);
  return {
    what: buying ? 'Still to buy' : 'Still to deliver',
    goods: build.needs.goods
      .map((good) => ({ good, tonnes: tonnes(good) }))
      .filter((one) => one.tonnes > 0)
      .sort((a, b) => b.tonnes - a.tonnes)
      .slice(0, 3),
  };
}

/** How many trips are left, and in whose ship: with more than one commander,
 * the one whose build it is, or else another with a cargo ship. */
export function tripsLeft(
  build: HaulBuild,
  answer: HaulAnswer,
): { trips: number; hold: number; whose: string | null } | null {
  const left = build.needs.left_t;
  if (left <= 0) return null;
  const each = answer.commanders ?? [];
  if (each.length < 2) {
    const hold = answer.hold_size_t ?? 0;
    const trips = tripsAtHold(left, hold);
    return trips === null ? null : { trips, hold, whose: whoseHold(answer) };
  }
  const owner = answer.my_commanders?.find(
    (one) => one.journal_fid === build.journal_fid,
  )?.commander_name;
  const haulers = each.filter((one) => isHauler(one.hold_size_t));
  const one =
    haulers.find((hauler) => hauler.commander_name === owner) ?? haulers[0];
  return one
    ? {
        trips: tripsAtHold(left, one.hold_size_t)!,
        hold: one.hold_size_t,
        whose: one.commander_name ?? null,
      }
    : null;
}

/** All of the member's commanders together, when they carry anything unsold. */
export function unsoldOf(
  answer: ExobiologyMySamples | undefined,
): ExobiologyHolding | null {
  const holding = answer?.holdings[0];
  return holding && holding.total_cr > 0 ? holding : null;
}

/** "117 M in samples, 3.0 M in scans". */
export function unsoldParts(holding: ExobiologyHolding): string {
  const scans = holding.scans?.worth_cr ?? 0;
  return [
    ...(holding.samples_cr > 0
      ? [`${credits(holding.samples_cr)} in samples`]
      : []),
    ...(scans > 0 ? [`${credits(scans)} in scans`] : []),
  ].join(', ');
}

export const hasJournals = (answer: ExobiologyMySamples | undefined): boolean =>
  answer?.holdings.some((one) => Boolean(one.read_to)) ?? false;
