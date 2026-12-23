// "It is finished. What now?": the sites the game has lately said are
// finished, one line for each system until the member puts it away, and the
// next step of the plan there.
import type { HaulSite, HaulTable } from '$lib/api/client';
import { isStale, tonnes } from './haul';
import { aboardCountsTwice, allAboard, type PlannedBuild } from './planned';

export interface FinishedHere {
  system: string;
  systemName: string | null;
  /** The sites' names, the newest first, and their market numbers. */
  names: string[];
  markets: number[];
  /** When the newest was finished, which is what putting the line away keeps. */
  at: string;
}

/** What the member has put away. */
export interface PutAway {
  /** By market number, on their account. */
  markets: ReadonlySet<number>;
  /** By system, in this browser alone, from before the account kept it: when
   * the newest site was finished whose line was put away. */
  before: Readonly<Record<string, string>>;
}

/** When a site was finished: read so, or its port seen standing. */
const finishedAt = (site: HaulSite): string => site.finished_at ?? site.read_at;

/** The finished sites that are still to be told of, one line for each system,
 * the newest first. `mine` is the systems the member has claimed, once any claim
 * is known: a friend's site they helped with is not theirs to go on from. */
function toTell(
  sites: readonly HaulSite[],
  putAway: PutAway,
  mine: ReadonlySet<string> | null,
  isNews: (site: HaulSite, at: string) => boolean,
): FinishedHere[] {
  const found = new Map<string, FinishedHere>();
  for (const site of [...sites].sort((a, b) =>
    finishedAt(b).localeCompare(finishedAt(a)),
  )) {
    const system = site.system_id64;
    const at = finishedAt(site);
    if (
      site.state !== 'complete' ||
      !system ||
      !isNews(site, at) ||
      (mine !== null && !mine.has(system)) ||
      putAway.markets.has(site.market_id) ||
      at <= (putAway.before[system] ?? '')
    )
      continue;
    const name = site.site_name ?? 'A site';
    const here = found.get(system);
    if (here) {
      here.names.push(name);
      here.markets.push(site.market_id);
    } else
      found.set(system, {
        system,
        systemName: site.system_name ?? null,
        names: [name],
        markets: [site.market_id],
        at,
      });
  }
  return [...found.values()];
}

/** The sites finished in the last fortnight. A port's news waits for a member
 * who was away: it is told from `from` on (away.ts). */
export const finishedLately = (
  sites: readonly HaulSite[],
  putAway: PutAway,
  mine: ReadonlySet<string> | null,
  now: Date,
  from: Date = now,
): FinishedHere[] =>
  toTell(
    sites,
    putAway,
    mine,
    (site, at) =>
      !isStale(at, now) ||
      (site.becomes_port === true && Date.parse(at) >= from.valueOf()),
  );

/** The sites finished after one time and by another. */
export const finishedBetween = (
  sites: readonly HaulSite[],
  putAway: PutAway,
  mine: ReadonlySet<string> | null,
  since: string,
  until: string,
): FinishedHere[] =>
  toTell(
    sites,
    putAway,
    mine,
    (_, at) =>
      Date.parse(at) > Date.parse(since) && Date.parse(at) <= Date.parse(until),
  );

/** "Judson Depot", "Judson Depot and Womack Landing", "Judson Depot and 3
 * more". */
export const named = ([first, second, ...rest]: readonly string[]): string =>
  second === undefined
    ? first
    : `${first} and ${rest.length === 0 ? second : `${rest.length + 1} more`}`;

/** "Judson Depot is finished.", "Judson Depot and 3 more are finished." */
export const finishedText = ({ names }: Pick<FinishedHere, 'names'>): string =>
  `${named(names)} ${names.length === 1 ? 'is' : 'are'} finished.`;

const about = (amount: number): string =>
  tonnes(amount < 1000 ? amount : Math.round(amount / 100) * 100);

/** "Next in your plan: step 12, Refinery hub, about 9,900 t, 3,200 t of it to
 * buy." `counting` is what the builds being counted need together: they may
 * want what is aboard too, and then it says so. */
export function nextText(next: PlannedBuild, counting: HaulTable): string {
  const { planned, needs } = next;
  const left = about(needs.left_t);
  const buy = about(needs.to_buy_t);
  const start = `Next in your plan: step ${planned.number}, ${planned.label}, about ${left}`;
  // Next to nothing of it is aboard.
  if (buy === left) return `${start}.`;
  const twice = aboardCountsTwice([{ needs: counting }, next])
    ? ' The builds you are counting need some of what is aboard too.'
    : '';
  return allAboard(next)
    ? `${start}. Everything for it is aboard.${twice}`
    : `${start}, ${buy} of it to buy.${twice}`;
}

const KEY = 'edfinder.haul.finished-seen';

/** What this browser had put away before the account kept it. It is only read:
 * what is put away now is a mark (marks/news-marks.ts). */
export function putAwayBefore(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): PutAway['before'] {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(KEY) ?? '{}');
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return {};
    return Object.fromEntries(
      Object.entries(kept).filter(
        (one): one is [string, string] => typeof one[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}
