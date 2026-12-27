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
import type { Marks } from '$lib/features/exobiology/exobiology';
import { leg } from '$lib/features/exobiology/good-order';
import { credits, worthSelling } from '$lib/features/exobiology/my-samples';
import { nextTarget } from '$lib/features/exobiology/next-targets';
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
import type {
  ColonyProjectRecord,
  NextTargets,
  NextTargetStop,
} from '$lib/persistence/storage';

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

/** The furthest any search looks. From further away another one is the next. */
const NEAR_LY = 100;
/** The next target of the last search, for one who is here by now. */
export function nextFrom(
  kept: NextTargets | null,
  marks: Marks,
  now: Date,
  here: NextTargetStop['place'],
): NextTargetStop | null {
  const near =
    kept && here
      ? {
          ...kept,
          stops: kept.stops.filter(
            ({ place }) => !place || leg(here, place, 1).ly <= NEAR_LY,
          ),
        }
      : kept;
  return nextTarget(near, marks, now);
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

/** The three goods to see to first, and how many more there are: what is still
 * to buy, or, once the carriers hold all of it, what is still to deliver. */
export function mostNeeded(build: HaulBuild): {
  what: 'Still to buy' | 'Still to deliver';
  goods: { good: HaulGood; tonnes: number }[];
  more: number;
} {
  const buying = build.needs.goods.some((good) => good.to_buy > 0);
  const tonnes = (good: HaulGood) => (buying ? good.to_buy : good.left);
  const all = build.needs.goods
    .map((good) => ({ good, tonnes: tonnes(good) }))
    .filter((one) => one.tonnes > 0)
    .sort((a, b) => b.tonnes - a.tonnes);
  return {
    what: buying ? 'Still to buy' : 'Still to deliver',
    goods: all.slice(0, 3),
    more: Math.max(0, all.length - 3),
  };
}

/** The name of the commander whose build it is; null where it is not known. */
export const ownerOf = (build: HaulBuild, answer: HaulAnswer): string | null =>
  answer.my_commanders?.find((one) => one.journal_fid === build.journal_fid)
    ?.commander_name ?? null;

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
  const owner = ownerOf(build, answer);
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

/** With what may be sold or lost already. */
const cargo = (one: ExobiologyHolding): number =>
  (one.older ?? []).reduce((sum, { worth_cr }) => sum + worth_cr, one.total_cr);

/** Whose: all of the member's commanders together, this one alone, or the one of
 * the others who carries most. */
export type Whose =
  'all' | Readonly<{ only: string | null }> | Readonly<{ not: string | null }>;
export function holdingOf(
  answer: ExobiologyMySamples | undefined,
  whose: Whose,
): ExobiologyHolding | null {
  const all = answer?.holdings ?? [];
  if (whose === 'all') return all[0] ?? null;
  // One commander is all of them, and is not named anywhere.
  if (all.length < 2) return 'only' in whose ? (all[0] ?? null) : null;
  const each = all.filter((one) => one.journal_fid);
  return (
    ('only' in whose
      ? each.find((one) => one.journal_fid === whose.only)
      : each
          .filter((one) => one.journal_fid !== whose.not)
          .toSorted((one, other) => cargo(other) - cargo(one))[0]) ?? null
  );
}
/** What is carried unsold, where that is worth a flight to sell it. */
export function unsoldOf(
  answer: ExobiologyMySamples | undefined,
  whose: Whose = 'all',
): ExobiologyHolding | null {
  const holding = holdingOf(answer, whose);
  return holding && worthSelling(holding) ? holding : null;
}

/** "117 M in samples, 3.0 M in scans", and "at least 3.0 M" where not every scan
 * is added up, as My samples says it. */
export function unsoldParts(holding: ExobiologyHolding): string {
  const scans = holding.scans?.worth_cr ?? 0;
  const least = holding.scans?.complete ? '' : 'at least ';
  return [
    ...(holding.samples_cr > 0
      ? [`${credits(holding.samples_cr)} in samples`]
      : []),
    ...(scans > 0 ? [`${least}${credits(scans)} in scans`] : []),
  ].join(', ');
}

export const hasJournals = (answer: ExobiologyMySamples | undefined): boolean =>
  answer?.holdings.some((one) => Boolean(one.read_to)) ?? false;
