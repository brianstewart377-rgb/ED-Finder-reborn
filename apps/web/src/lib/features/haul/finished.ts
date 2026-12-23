// "It is finished. What now?": the sites the game has lately said are
// finished, one line for each system until the member puts it away, and the
// next step of the plan there.
import type { HaulSite } from '$lib/api/client';
import { isStale, tonnes } from './haul';
import type { PlannedBuild } from './planned';

export interface FinishedHere {
  system: string;
  systemName: string | null;
  /** The sites' names, the newest first. */
  names: string[];
  /** When the newest was read, which is what putting the line away keeps. */
  at: string;
}

/** By system: when the newest site was read whose line has been put away. */
export type PutAway = Readonly<Record<string, string>>;

/** The systems with a site finished in the last fortnight that the member has
 * not put away yet, the newest first. `mine` is the systems the member has
 * claimed, once any claim is known: a friend's site they helped with is not
 * theirs to go on from. */
export function finishedLately(
  sites: readonly HaulSite[],
  putAway: PutAway,
  mine: ReadonlySet<string> | null,
  now: Date,
): FinishedHere[] {
  const found = new Map<string, FinishedHere>();
  for (const site of [...sites].sort((a, b) =>
    b.read_at.localeCompare(a.read_at),
  )) {
    const system = site.system_id64;
    if (
      site.state !== 'complete' ||
      !system ||
      isStale(site.read_at, now) ||
      (mine !== null && !mine.has(system)) ||
      site.read_at <= (putAway[system] ?? '')
    )
      continue;
    const name = site.site_name ?? 'A site';
    const here = found.get(system);
    if (here) here.names.push(name);
    else
      found.set(system, {
        system,
        systemName: site.system_name ?? null,
        names: [name],
        at: site.read_at,
      });
  }
  return [...found.values()];
}

/** "Judson Depot is finished.", "Judson Depot and Womack Landing are
 * finished.", "Judson Depot and 3 more are finished." */
export function finishedText({ names }: Pick<FinishedHere, 'names'>): string {
  const [first, second] = names;
  if (names.length === 1) return `${first} is finished.`;
  return `${first} and ${names.length === 2 ? second : `${names.length - 1} more`} are finished.`;
}

/** "Next in your plan: step 12, Refinery hub, about 9,900 t." */
export function nextText({ planned, needs }: PlannedBuild): string {
  const about =
    needs.left_t < 1000 ? needs.left_t : Math.round(needs.left_t / 100) * 100;
  return `Next in your plan: step ${planned.number}, ${planned.label}, about ${tonnes(about)}.`;
}

const KEY = 'edfinder.haul.finished-seen';

export function loadPutAway(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): PutAway {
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

export function savePutAway(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  putAway: PutAway,
): void {
  try {
    storage?.setItem(KEY, JSON.stringify(putAway));
  } catch {
    // Private windows and full storage: it lasts until the page closes.
  }
}
