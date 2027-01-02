/**
 * What a port at a body is from day one, and from which build on it is what was
 * asked for. "Up to 840%" alone was read as "a Refinery port", where a port starts
 * as Extraction and Industrial and has no Refinery at all.
 *
 * The numbers are the planner's: what the port starts with, and what each build on
 * the ground of that body adds to the economy, and to no other
 * (tests/test_find_port_start.py holds this to the planner itself).
 */
import type {
  EconomyCardNumbers,
  EconomyCardOtherEconomy,
  EconomyCardPick,
} from '$lib/api/client';
import { economyPercent } from '$lib/features/plan/economy-presentation';
import { inARow } from '$lib/words/in-a-row';
import { shortBodyName } from '$lib/features/plan/locations';
import { economyLabel } from './economy-words';
import { marketOf, type Market } from './where-to-build';

type Numbers = Pick<
  EconomyCardNumbers,
  'economy' | 'port_starts_with' | 'ground_adds' | 'ground_slots_used'
>;
type Other = Pick<EconomyCardOtherEconomy, 'economy' | 'value'>;

/** How many builds there put the economy ahead of every other at that port: 0 where
 * it is from the start, null where all its ground slots do not do it. */
export function buildsToLead(
  { port_starts_with: starts, ground_adds: adds, ground_slots_used }: Numbers,
  others: readonly Other[],
): number | null {
  const ahead = Math.max(0, ...others.map(({ value }) => value));
  if (starts > ahead) return 0;
  if (!adds || adds <= 0) return null;
  // In whole per cent: 2.4 - 1.2 is not 1.2 to a computer.
  const percent = (value: number) => Math.round(value * 100);
  const builds = Math.floor(percent(ahead - starts) / percent(adds) + 1e-9) + 1;
  return builds <= ground_slots_used ? builds : null;
}

/** "first", "second", "4th", "21st". */
export function nth(count: number): string {
  if (count <= 3) return ['', 'first', 'second', 'third'][count];
  const last = count % 100;
  const end =
    last >= 11 && last <= 13
      ? 'th'
      : (['th', 'st', 'nd', 'rd'][count % 10] ?? 'th');
  return `${count}${end}`;
}

const withArticle = (words: string): string =>
  `${/^[aeiou]/iu.test(words) ? 'An' : 'A'} ${words}`;

const named = ({ economy, value }: Other): string =>
  `${economyLabel(economy)} ${economyPercent(value)}`;

export interface PortStart {
  /** It is what was asked for from the start. */
  readonly good: boolean;
  readonly words: string;
  /** And nothing else comes with it. */
  readonly clean?: boolean;
}

/** What else a port there sells, in the words of the system's own page: only for a
 * search for one economy, as a pair has its other economies in the line below. */
export function marketAt(
  pick: Pick<EconomyCardPick, 'numbers' | 'also_at_that_port'>,
): Market | null {
  const [own, second] = pick.numbers;
  if (!own || second) return null;
  return marketOf(
    {
      starts_with: [
        { economy: own.economy, value: own.port_starts_with },
        ...pick.also_at_that_port,
      ].filter(({ value }) => value > 0),
    },
    own.economy,
    own.ground_part,
  );
}

/** The body that the system's own page names first, where it is another one, and why:
 * a search goes by how its orders are stored, and two pages never name two bodies
 * without saying why. Where the cleaner markets were asked for it is the better one;
 * where the highest number was, it is another way to go. */
export function otherBody(
  pick: Pick<EconomyCardPick, 'numbers' | 'system_page'>,
  system: string | null,
  order?: string,
): string | null {
  const other = pick.system_page;
  if (!other) return null;
  const room = `${other.ground_slots}${other.ground_slots_at_limit ? '+' : ''}`;
  const why = {
    clean: 'no other economy',
    cleaner: 'fewer other economies',
    each_build: 'each build adds more',
    room: 'more room',
    better_company: 'less gets in the way',
    starts_with_it: `starts with more ${economyLabel(pick.numbers[0].economy)}`,
  }[other.why];
  return `${order === 'purest' ? 'Better to build' : 'Or build'} at body ${
    system ? shortBodyName(other.name, system) : other.name
  }: ${why}${
    other.ground_slots
      ? `, ${other.why === 'room' ? '' : 'room for '}${room}${other.why === 'room' ? ' builds' : ''}`
      : ''
  }.`;
}

/** The line on a result: null where no economy was asked for. */
export function portStart(
  pick: Pick<EconomyCardPick, 'numbers' | 'also_at_that_port'>,
): PortStart {
  const { numbers, also_at_that_port: others } = pick;
  const asked = numbers.map(({ economy }) => economyLabel(economy));
  const starts = [
    ...numbers.map(({ economy, port_starts_with: value }) => ({
      economy,
      value,
    })),
    ...others,
  ]
    .filter(({ value }) => value > 0)
    .toSorted((one, other) => other.value - one.value);
  const builds = numbers.map((each) => buildsToLead(each, others));
  if (builds.every((each) => each === 0)) {
    const beside = others.length
      ? `, with ${inARow(others.map(named))} beside it`
      : '';
    return {
      good: true,
      words: `${withArticle(inARow(asked))} port from day one${beside}`,
      clean: others.length === 0,
    };
  }
  // Level with one other: a port sells the goods of its two strongest, so it has
  // those of both (docs/development/what-ports-sell.md).
  const [own] = numbers;
  const level = others.filter(({ value }) => value >= own.port_starts_with);
  if (
    numbers.length === 1 &&
    level.length === 1 &&
    level[0].value === own.port_starts_with
  )
    return {
      good: true,
      words: `${withArticle(asked[0])} port from day one, level with ${named(level[0])}${
        builds[0] ? `. It leads from your ${nth(builds[0])} build there.` : ''
      }`,
    };
  const start = starts.length
    ? `Starts as ${inARow(starts.map(named))}`
    : 'Starts with no economy';
  const late = numbers.flatMap(({ economy }, at) => {
    const count = builds[at];
    if (count === 0) return [];
    const name = economyLabel(economy);
    return count === null
      ? [`Builds on the ground alone never put ${name} ahead`]
      : [
          `${name} ${others.length ? 'leads' : 'comes'} from your ${nth(count)} ${numbers.length > 1 ? `${name} ` : ''}build there`,
        ];
  });
  return { good: false, words: `${[start, ...late].join('. ')}.` };
}
