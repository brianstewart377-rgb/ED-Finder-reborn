// THE RULES of where a hold helps the power most. Not by the credits: the same credits
// move any system as far (MERITS_A_POINT in rates.ts), so what counts is where that
// changes something by Thursday. What each pays the member is worked out in sum.ts all
// the same, and said.
import type { MiningGoal } from '$lib/persistence/storage';
import { isUnsure, type Trip } from './order';
import {
  CREDITS_A_MERIT_FREE,
  LEVEL_POINTS,
  MERITS_A_POINT,
  POINTS_TO_WIN,
} from './rates';
import { isLastWeeks } from './sum';

/** How a system of the power's own stands, the neediest first. */
export const NEEDS = [
  /** It is short of what its level takes, and falls on Thursday as it is. */
  'falling',
  /** A few holds take it to the next one. */
  'near',
  /** It keeps its level by little. */
  'thin',
  /** More was done against it than for it this week, and not just a little. */
  'behindhand',
  'rising',
  /** A Stronghold that is well held: there is no level above it. */
  'safe',
  /** It has what the next level takes, and gets it on Thursday. */
  'there',
  /** Its figures are not known. */
  'unknown',
  /** They are from before this week's change. */
  'old',
] as const;
/** How a free one stands. */
export const RACES = [
  'ahead',
  'behind',
  'won',
  'unknown',
  /** Somebody had enough before this week's change: it was decided then. */
  'old',
] as const;
/** And one of another power's. */
export const WEAK = [
  'weak',
  'unknown',
  'old',
  /** A Stronghold: a carrier may stand there, and then it pays nothing. */
  'perhaps',
] as const;
export type Kind =
  (typeof NEEDS)[number] | (typeof RACES)[number] | (typeof WEAK)[number];

export interface Need {
  kind: Kind;
  /** Points above the foot of its level, less than 0 where it is short of it; or done
   * for a free one. */
  points: number | null;
  /** Points that it is short of: of the next level, or to win it. */
  short: number | null;
  /** More done against it than for it this week, in points; less than 0: it gains. Much
   * of it is likely the game's own charge on a strong system at the turn of the week, which
   * never takes it below a quarter of its level: so it is not said that anybody is at
   * work against it, nor when it would fall. */
  loss: number | null;
  /** It was last seen before this week's change: what would happen on Thursday has. */
  stale: boolean;
  /** The other power that is the furthest in a free one. */
  rival: { power: string; points: number } | null;
}

/** So many holds are an evening or three. */
export const NEAR_HOLDS = 5;
/** A loss is one from this on. OURS, as ATTACKED_AT_LEAST in rates.ts. */
export const LOSS_FROM = 10_000;
/** Less than this either way is about even. */
export const EVEN = LOSS_FROM / 10;
/** So few points are little to keep a level with. OURS, a guess: of 204 held systems
 * round Tau Bootis 4 had more than that done against them in a week (1 January 2027). */
export const THIN = 40_000;
/** A power so close behind, by what it has of ours, can still take a free one. */
export const CLOSE_BEHIND = 0.8;

/** What a hold brings the power, in points. */
export const pointsOf = (credits: number): number =>
  credits / CREDITS_A_MERIT_FREE / MERITS_A_POINT;
/** And how many full holds so many points are. */
export const holdsFor = (points: number, trip: Trip): number =>
  Math.max(1, Math.ceil(points / pointsOf(trip.load.credits)));

/** THE RULE of what a system's progress can be. Below 0 is real: it is short of its
 * level. The game writes that as a huge number, its points taken from 2 to the power of
 * 32, and Spansh's file has it as a number below 0: seven systems of the whole galaxy on
 * 2 January 2027, all Exploited, each a clean figure of six decimals once 12,271.335 is
 * put back. What is a whole level below, or the huge number itself, says nothing. Above 1
 * there is no end to speak of: Strongholds of 3 to 5 are real. */
const LEAST_PROGRESS = -1;
const MOST_PROGRESS = 100;
const isProgress = (progress: number | null): progress is number =>
  progress !== null && progress >= LEAST_PROGRESS && progress <= MOST_PROGRESS;

/** One that is held: by the power, or by another one. */
function level(trip: Trip, now: number) {
  const { state, control_progress, reinforcement, undermining } = trip.mine;
  const all = LEVEL_POINTS[state as keyof typeof LEVEL_POINTS];
  const points = isProgress(control_progress)
    ? Math.round(control_progress * all)
    : null;
  const loss =
    reinforcement === null || undermining === null
      ? null
      : undermining - reinforcement;
  return {
    stale: isLastWeeks(trip.mine.power_seen_at, now),
    points,
    loss,
    short: points === null || state === 'Stronghold' ? null : all - points,
    rival: null,
  };
}

function ofOurs(trip: Trip, now: number): Need {
  const of = level(trip, now);
  const { points, loss, short, stale } = of;
  const kind = (): Kind => {
    if (stale) return 'old';
    if (points === null || loss === null) return 'unknown';
    if (points < 0) return 'falling';
    if (short !== null && short > 0 && holdsFor(short, trip) <= NEAR_HOLDS)
      return 'near';
    if (points < THIN) return 'thin';
    if (loss >= LOSS_FROM) return 'behindhand';
    if (short === null) return 'safe';
    return short > 0 ? 'rising' : 'there';
  };
  return { kind: kind(), ...of };
}

function ofFree({ free }: Trip, now: number): Need {
  const stale = isLastWeeks(free?.power_seen_at ?? null, now);
  const inPoints = (progress: number): number =>
    Math.round(progress * POINTS_TO_WIN);
  const [first] = (free?.others ?? [])
    .flatMap(({ power, progress }) =>
      progress ? [{ power, points: inPoints(progress) }] : [],
    )
    .toSorted((one, other) => other.points - one.points);
  const rival = first ?? null;
  const points =
    typeof free?.progress === 'number' ? inPoints(free.progress) : null;
  const theirs = rival?.points ?? 0;
  const kind = (): Kind => {
    if (points === null) return 'unknown';
    // Less than that stays from week to week, until somebody wins it.
    if (stale && Math.max(points, theirs) >= POINTS_TO_WIN) return 'old';
    if (theirs >= points && theirs > 0) return 'behind';
    return points >= POINTS_TO_WIN && theirs < points * CLOSE_BEHIND
      ? 'won'
      : 'ahead';
  };
  return {
    kind: kind(),
    points,
    // To have the most of all, and enough.
    short:
      points === null
        ? null
        : Math.max(POINTS_TO_WIN, theirs + 1, points + 1) - points,
    loss: null,
    stale,
    rival,
  };
}

function ofTheirs(trip: Trip, now: number): Need {
  const of = level(trip, now);
  const kind = (): Kind => {
    if (trip.mine.state === 'Stronghold') return 'perhaps';
    if (of.stale) return 'old';
    return of.points === null ? 'unknown' : 'weak';
  };
  return { kind: kind(), ...of };
}

export type HelpGoal = Exclude<MiningGoal, 'me'>;
export const needOf = (trip: Trip, goal: HelpGoal, now: number): Need =>
  goal === 'hold'
    ? ofOurs(trip, now)
    : goal === 'take'
      ? ofFree(trip, now)
      : ofTheirs(trip, now);

/** Of another power's system: what it pays is known only where they have sold in one
 * themselves, and not where that power's Stronghold Carrier was seen. */
export const weakeningPays = ({ rates, mine }: Trip): boolean =>
  rates[0].of === 'anothers' && !mine.carrier_seen_at;

const PLACES: Readonly<Record<HelpGoal, readonly Kind[]>> = {
  hold: NEEDS,
  take: RACES,
  weaken: WEAK,
};
/** Within one kind, the less the sooner: the holds that it takes, or else the points that
 * keep its level. */
function within({ kind, points, short }: Need, trip: Trip): number {
  if (
    kind === 'near' ||
    kind === 'rising' ||
    kind === 'ahead' ||
    kind === 'behind'
  )
    return short === null ? Infinity : holdsFor(short, trip);
  return points ?? Infinity;
}

/** The places for that goal, the one that a hold helps most first. What cannot be sold
 * well stands behind in its kind. */
export function helpOrder(
  trips: readonly Trip[],
  goal: HelpGoal,
  now: number,
): Trip[] {
  return trips
    .filter(({ free }) => (goal === 'take') === (free !== null))
    .map((trip): Trip =>
      goal !== 'weaken'
        ? trip
        : {
            ...trip,
            // Players say that goods give no merits where that power's Stronghold
            // Carrier is.
            out: trip.mine.carrier_seen_at ? 'carrier' : trip.out,
            // Without a sale of theirs there, what the other way pays is not known either.
            orElse:
              weakeningPays(trip) || trip.orElse?.load.core
                ? trip.orElse
                : null,
          },
    )
    .map((trip) => ({ trip, need: needOf(trip, goal, now) }))
    .toSorted(
      (one, other) =>
        Number(one.trip.out !== null) - Number(other.trip.out !== null) ||
        PLACES[goal].indexOf(one.need.kind) -
          PLACES[goal].indexOf(other.need.kind) ||
        Number(isUnsure(one.trip)) - Number(isUnsure(other.trip)) ||
        within(one.need, one.trip) - within(other.need, other.trip) ||
        one.trip.mine.distance_ly - other.trip.mine.distance_ly,
    )
    .map(({ trip }) => trip);
}
