// "Since you were last here", in words: at most five lines, one of each kind,
// each with the page it opens. Several of a kind are one line. What is new, and
// since when, the site says (edfinder_api/last_visit.py); which builds are
// finished is Haul's own rule (haul/finished.ts).
import type {
  HaulSharedBuild,
  LastVisit,
  NewsFight,
  NewsSystem,
  SeenPort,
} from '$lib/api/client';
import { named, type FinishedHere } from '$lib/features/haul/finished';
import { buildNames } from '$lib/features/haul/haul';
import { shareWords } from '$lib/features/ports/ports';
import { economyWords } from '$lib/features/plan/economy-presentation';

export interface Line {
  what: 'finished' | 'shared' | 'lived-in' | 'fight' | 'claimed';
  text: string;
  /** Not resolved yet. */
  href: string;
}

const list = (systems: readonly NewsSystem[]): string =>
  named(systems.map((one) => one.system_name ?? 'a system'));
/** The one system's page, or the page that lists them all. */
const page = (
  systems: readonly NewsSystem[],
  tab: string,
  all: string,
): string =>
  systems.length === 1 ? `/system?system=${systems[0].system_id64}${tab}` : all;

/** ": Refinery 155%, Industrial 40%", from a player's docking; nothing while
 * nobody has docked there who sent the figures in. */
export function becameText(port: Pick<SeenPort, 'economies'> | null): string {
  const known = (port?.economies ?? [])
    .filter((one) => typeof one.share === 'number' && one.share > 0)
    .sort((a, b) => b.share! - a.share!)
    .slice(0, 2);
  return known.length === 0
    ? ''
    : `: ${known.map((one) => `${economyWords(one.name)} ${shareWords(one.share!)}`).join(', ')}`;
}

function finishedLine(
  finished: readonly FinishedHere[],
  port: Pick<SeenPort, 'economies'> | null,
): Line[] {
  const names = finished.flatMap((one) => one.names);
  if (names.length === 0) return [];
  return [
    {
      what: 'finished',
      text:
        names.length === 1
          ? `${names[0]} is finished${becameText(port)}`
          : `${named(names)} are finished`,
      href:
        finished.length === 1
          ? `/build/plan?system=${finished[0].system}`
          : '/build/haul',
    },
  ];
}

function sharedLine(shared: readonly HaulSharedBuild[]): Line[] {
  if (shared.length === 0) return [];
  const [first] = shared;
  const one = shared.every((build) => build.owner_name === first.owner_name);
  return [
    {
      what: 'shared',
      text:
        shared.length === 1
          ? `${first.owner_name} shared a build with you: ${buildNames(first).site}`
          : `${one ? first.owner_name : 'Friends'} shared ${shared.length} builds with you`,
      href:
        shared.length === 1
          ? `/build/haul?build=${first.market_id}`
          : '/build/haul',
    },
  ];
}

const FIGHTS: Record<NewsFight['kind'], readonly [one: string, more: string]> =
  {
    war: ['War', 'Wars'],
    civil_war: ['Civil war', 'Civil wars'],
    election: ['Election', 'Elections'],
  };
function fightLine(fights: readonly NewsFight[]): Line[] {
  if (fights.length === 0) return [];
  const [first] = fights;
  const what = fights.every((one) => one.kind === first.kind)
    ? FIGHTS[first.kind][fights.length === 1 ? 0 : 1]
    : 'Wars and elections';
  return [
    {
      what: 'fight',
      text: `${what} in ${list(fights)}`,
      href: page(fights, '&tab=factions', '/system/factions'),
    },
  ];
}

export function linesOf(
  news: LastVisit,
  finished: readonly FinishedHere[],
  /** What the one finished port became, when there is one and it is known. */
  port: Pick<SeenPort, 'economies'> | null,
  /** Every build shared with the member that is still being built. */
  shared: readonly HaulSharedBuild[],
): Line[] {
  const { lived_in: settled, claimed } = news;
  return [
    ...finishedLine(finished, port),
    ...sharedLine(
      shared.filter((build) => news.shared.includes(build.market_id)),
    ),
    ...(settled.length > 0
      ? [
          {
            what: 'lived-in' as const,
            text: `People live in ${list(settled)} now`,
            href: page(settled, '&tab=stations', '/build'),
          },
        ]
      : []),
    ...fightLine(news.fights),
    ...(claimed.length > 0
      ? [
          {
            what: 'claimed' as const,
            text: `${list(claimed)}, which you saved, ${claimed.length === 1 ? 'has' : 'have'} been claimed`,
            href: page(claimed, '', '/find?open=saved'),
          },
        ]
      : []),
  ];
}
