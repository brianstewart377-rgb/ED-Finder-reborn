// What the Mining page says of a place where a hold helps the power.
import type { MiningPlaces, MiningWay } from '$lib/api/client';
import { ago } from '$lib/words/ago';
import { counted, figure } from '$lib/words/figures';
import {
  EVEN,
  holdsFor,
  NEAR_HOLDS,
  needOf,
  pointsOf,
  weakeningPays,
  type HelpGoal,
  type Kind,
  type Need,
} from './help';
import type { Trip } from './order';
import { LEVEL_POINTS, POINTS_TO_WIN, REACH_LY } from './rates';
import { toHundreds } from './sum';
import type { HowSure } from './Sure.svelte';
import { MINER, ranOut, toTheFirstNone } from './words';

export interface Line {
  good: boolean;
  text: string;
  how: HowSure;
  /** Why it is that sure. */
  words?: string;
}

/** What makes it stand where it stands. */
const KINDS: Readonly<
  Record<Exclude<Kind, 'weak' | 'unknown' | 'old'>, string>
> = {
  falling: 'Short of keeping its level',
  near: 'Close to its next level',
  thin: 'Little in reserve',
  behindhand: 'Less was done for it than against it',
  rising: 'Its next level is some way off',
  safe: 'A Stronghold, well held',
  there: 'Has what its next level takes',
  ahead: 'We are ahead',
  behind: 'Another power is ahead',
  won: 'Has enough to be won on Thursday',
  perhaps: 'A Stronghold: a Stronghold Carrier may be there',
};
export function kindWords(trip: Trip, goal: HelpGoal, now: number): string {
  const { kind, points } = needOf(trip, goal, now);
  switch (kind) {
    case 'weak':
      return `${figure(Math.max(0, points ?? 0))} points to take off`;
    case 'unknown':
      return trip.free ? 'How far we are is not known' : NOT_KNOWN;
    case 'old':
      return trip.free
        ? 'Decided since it was last seen'
        : "Not seen since this week's change";
    default:
      return KINDS[kind];
  }
}
const NOT_KNOWN = 'How strongly it is held is not known';
/** "a Stronghold, well held", after other words. */
export const lower = (words: string): string =>
  words[0].toLowerCase() + words.slice(1);
const NEEDY: readonly Kind[] = ['falling', 'near', 'thin', 'behindhand'];
/** Of the first: whether it wants somebody now. */
export function firstLabel(trip: Trip, goal: HelpGoal, now: number): string {
  const { kind } = needOf(trip, goal, now);
  const words = kindWords(trip, goal, now);
  if (trip.free)
    return `${kind === 'ahead' ? 'Nearest of those we lead in' : words}: ${trip.free.system.name}`;
  if (goal === 'weaken' || kind === 'old' || kind === 'unknown') return words;
  // Nobody works against it: it is the first of these, and in no danger by that.
  if (kind === 'thin' && trip.mine.undermining === 0)
    return 'Nothing against it this week, but little in reserve';
  const what = `${NEEDY.includes(kind) ? 'First for your power' : 'None of these is in need'}: ${lower(words)}`;
  return trip.stands === 'attacked' ? `${what}, and likely pays best` : what;
}

const A_POINT =
  'Players counted about 4 merits for one point, before what Frontier takes off. What is taken off is yours, and not your power’s.';
const holds = (points: number, trip: Trip): string =>
  counted(holdsFor(points, trip), 'full hold');
const BELOW = {
  Exploited: 'free again',
  Fortified: 'only Exploited',
  Stronghold: 'only Fortified',
} as const;
const ABOVE = { Exploited: 'Fortified', Fortified: 'Stronghold' } as const;

/** What was done there this week. */
const weekWords = (done: number, against: number): string =>
  done + against === 0
    ? 'Nobody has touched it this week'
    : `This week ${figure(done)} points for it and ${against ? figure(against) : 'none'} against`;

const levelWords = (points: number, state: keyof typeof BELOW): string =>
  points < 0
    ? `${figure(-points)} points short of keeping its level: likely ${BELOW[state]} on Thursday if nothing is done for it`
    : `${figure(points)} points in reserve: without them it is ${BELOW[state]}`;

function ofHeld(trip: Trip, need: Need, theirs: boolean): Line[] {
  const { points, loss, short, kind, stale } = need;
  const { reinforcement, undermining } = trip.mine;
  const state = trip.mine.state as keyof typeof LEVEL_POINTS;
  if (stale)
    return [
      {
        good: false,
        text: "Seen before this week's change: how strongly it is held now is not known",
        how: 'seen',
      },
    ];
  const lines: Line[] = [];
  if (points === null)
    lines.push({ good: false, text: NOT_KNOWN, how: 'seen' });
  else
    lines.push({
      good: theirs || (kind !== 'falling' && kind !== 'thin'),
      text: levelWords(points, state),
      how: 'worked',
      words: `Its place in its level, by the ${figure(LEVEL_POINTS[state])} points that the level has. This week's work is in it.`,
    });
  if (points !== null && points < 0 && !theirs)
    lines.push({
      good: holdsFor(-points, trip) <= NEAR_HOLDS,
      text: `${holds(-points, trip)} to keep it, if no more is done against it`,
      how: 'guess',
      words: A_POINT,
    });
  // What he can do about it: a hold has hundreds to thousands of points.
  if (kind === 'thin' && !theirs)
    lines.push({
      good: true,
      text: `Your hold adds about ${figure(toHundreds(pointsOf(trip.load.credits)))} points`,
      how: 'guess',
      words: A_POINT,
    });
  if (loss !== null)
    lines.push({
      good: theirs ? loss >= EVEN : loss < EVEN,
      text: weekWords(reinforcement ?? 0, undermining ?? 0),
      how: 'seen',
      words:
        'In a strong system much of what is against it is likely the game’s own charge at the turn of the week. Who did the rest is not known.',
    });
  // What is short of its level has that to make good first.
  if (theirs || kind === 'falling') return lines;
  if (loss !== null && loss >= EVEN)
    lines.push({
      good: holdsFor(loss, trip) <= NEAR_HOLDS,
      text: `${holds(loss, trip)} of yours ${holdsFor(loss, trip) === 1 ? 'makes' : 'make'} up for that`,
      how: 'guess',
      words: A_POINT,
    });
  if (short !== null && state !== 'Stronghold') {
    const next = ABOVE[state];
    lines.push(
      short > 0
        ? {
            good: kind === 'near',
            text: `${holds(short, trip)} to ${next}: then it reaches ${REACH_LY[next]} ly`,
            how: 'guess',
            words: `${figure(short)} points more. ${A_POINT} A free system counts only within reach of a Fortified one or a Stronghold.`,
          }
        : {
            good: true,
            text: `It is ${next} on Thursday, if it stays so`,
            how: 'worked',
          },
    );
  }
  return lines;
}

function ofFree(trip: Trip, need: Need): Line[] {
  const { points, rival, short, kind, stale } = need;
  if (points === null || short === null)
    return [
      {
        good: false,
        text: 'Your power works on it: how far is not known',
        how: 'seen',
      },
    ];
  const lines: Line[] = [
    {
      good: true,
      text: `${figure(points)} of ${figure(POINTS_TO_WIN)} points: ${figure((points / POINTS_TO_WIN) * 100, 0)}% of the way${stale ? ", before this week's change" : ''}`,
      how: 'seen',
    },
    rival
      ? {
          good: kind !== 'behind',
          text: `${rival.power} ${stale ? 'had' : 'has'} ${figure(rival.points)}${kind === 'behind' ? ', and the most gets it' : ''}`,
          how: 'seen',
          words:
            'On Thursday it goes to the power that has the most, once that is 120,000. Players say so.',
        }
      : { good: true, text: 'No other power has begun', how: 'seen' },
  ];
  if (kind === 'old')
    return [
      ...lines,
      {
        good: false,
        text: 'That was enough to be won on Thursday: whose it is now is not known',
        how: 'worked',
      },
    ];
  lines.push(
    kind === 'won'
      ? {
          good: false,
          text: 'It needs no more, if nobody passes you by Thursday',
          how: 'worked',
        }
      : {
          good: holdsFor(short, trip) <= NEAR_HOLDS,
          text: `${holds(short, trip)} to win it${stale ? ', if nothing was done since' : ''}`,
          how: 'guess',
          words: `${figure(short)} points more. ${A_POINT} They stay from week to week until somebody wins it, players say.`,
        },
  );
  return lines;
}

/** Why a hold helps there, line by line. */
export function helpLines(trip: Trip, goal: HelpGoal, now: number): Line[] {
  const need = needOf(trip, goal, now);
  if (goal === 'take') return ofFree(trip, need);
  const lines = ofHeld(trip, need, goal === 'weaken');
  if (goal === 'weaken' && trip.mine.carrier_seen_at)
    lines.push({
      good: false,
      text: `A Stronghold Carrier of theirs was seen here ${ago(trip.mine.carrier_seen_at, now)}: it pays no merits`,
      how: 'seen',
      words: 'That goods pay nothing where one stands, players say.',
    });
  else if (goal === 'weaken' && trip.mine.state === 'Stronghold')
    lines.push({
      good: false,
      text: 'A Stronghold Carrier of theirs may be here, and then it pays no merits',
      how: 'guess',
      words:
        'None is on record here. They stand in Strongholds, and not each of them is reported.',
    });
  return lines;
}

/** The one line of it that a small tile has room for. */
export function helpShort(trip: Trip, goal: HelpGoal, now: number): string {
  const { kind, points, short, loss, stale } = needOf(trip, goal, now);
  const state = trip.mine.state as keyof typeof BELOW;
  if (goal === 'take') {
    if (points === null || short === null)
      return 'How far your power is there is not known.';
    if (kind === 'old')
      return 'Somebody had enough on Thursday: whose it is now is not known.';
    return kind === 'won'
      ? `${figure(points)} points: it needs no more.`
      : `${figure(points)} of ${figure(POINTS_TO_WIN)} points${stale ? " before this week's change" : ''}, ${holds(short, trip)} to win it.`;
  }
  if (stale) return "Seen before this week's change.";
  if (points === null) return `${NOT_KNOWN}.`;
  if (goal === 'hold') {
    if (points < 0)
      return `${holds(-points, trip)} to keep it ${state}, if no more is done against it.`;
    if (kind === 'behindhand' && loss !== null)
      return `${holds(loss, trip)} of yours ${holdsFor(loss, trip) === 1 ? 'makes' : 'make'} up for that.`;
    if ((kind === 'near' || kind === 'rising') && short !== null)
      return `${holds(short, trip)} to ${ABOVE[state as keyof typeof ABOVE]}.`;
  }
  return goal === 'weaken' && points >= 0
    ? `Without them it is ${BELOW[state]}.`
    : `${levelWords(points, state)}.`;
}

/** What a small tile says of it. */
export interface HelpTile {
  /** This week's work, for it and against it; null where that is not known. */
  week: { done: number; against: number } | null;
  /** Of a free one: how far the power is, in hundredths. */
  way: number | null;
  short: string;
  /** What a hold pays there is known. */
  merits: boolean;
}
export function helpTile(trip: Trip, goal: HelpGoal, now: number): HelpTile {
  const { stale, points } = needOf(trip, goal, now);
  const { reinforcement, undermining } = trip.mine;
  return {
    week:
      goal === 'take' || stale || reinforcement === null || undermining === null
        ? null
        : { done: reinforcement, against: undermining },
    way:
      goal === 'take' && points !== null
        ? Math.round((points / POINTS_TO_WIN) * 100)
        : null,
    short: helpShort(trip, goal, now),
    merits: goal !== 'weaken' || weakeningPays(trip),
  };
}

/** What may make it another figure than that of their own sales. */
export const MAY_PAY_LESS =
  'A strong system, and one far from your own, pay less, players say.';
/** What is said in the place of the merits where nobody has measured them. */
export const NO_FIGURE =
  'Frontier adds 15% for weakening. A strong system, and one far from your own, pay less, players say: how much, nobody has published.';

/** Where the search ran out, for a goal of the power's. */
export function helpRanOut(
  answer: MiningPlaces,
  trips: readonly Trip[],
  goal: HelpGoal,
  hold: number,
  how: MiningWay,
): [number, string][] {
  if (goal === 'hold') return ranOut(answer, trips, hold, how);
  const { counts, power } = answer;
  return toTheFirstNone([
    ...((goal === 'take'
      ? [
          [
            counts.free,
            `free ${counts.free === 1 ? 'system' : 'systems'} here that ${power} works on.`,
          ],
          [
            counts.free_with_buyer,
            'of them have a port that buys mined goods.',
          ],
          [
            counts.free_with_mine,
            `of those are near enough to a ring of your power's: ${REACH_LY.Fortified} ly from a Fortified system, ${REACH_LY.Stronghold} from a Stronghold.`,
          ],
        ]
      : [
          [
            counts.held,
            `${counts.held === 1 ? 'system here belongs' : 'systems here belong'} to another power.`,
          ],
          [counts.with_buyer, 'of them have a port that buys mined goods.'],
          [counts.with_ring, 'of those have a ring to mine.'],
        ]) as [number, string][]),
    [
      trips.length,
      `of those have something in the ring that the port buys, for ${MINER[how]}.`,
    ],
  ]);
}

export const GOALS: Readonly<Record<HelpGoal, string>> = {
  hold: 'Hold ours',
  take: 'Take a free one',
  weaken: 'Weaken another',
};
export const LOOKING: Readonly<Record<HelpGoal, (power: string) => string>> = {
  hold: (power) => `what ${power} holds`,
  take: (power) => `the free systems that ${power} works on`,
  weaken: () => 'what other powers hold',
};
/** "No place within 50 ly ... for a laser miner". */
export const NOTHING: Readonly<Record<HelpGoal, string>> = {
  hold: 'helps to hold one of ours',
  take: 'helps to take a free system',
  weaken: 'helps to weaken another power',
};
