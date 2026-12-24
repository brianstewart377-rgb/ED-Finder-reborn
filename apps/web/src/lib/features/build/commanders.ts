// Whose to show, for a member with more than one commander: one choice, kept in
// this browser, for the Build cards, Haul's list, My factions, My samples, whose
// place Exobiology and a planned trip start from (features/last-seen), and the
// map's colonies and flight log.
//
// The site says whose each is (claims.whose in the API): the commander who
// claimed the system, whoever hauls there; with no claim of it known, the one
// who docked. Until that is known it is nobody's, and only All shows it.
import { figure } from '$lib/words/figures';
import type { HaulCommander } from '$lib/api/client';

type Whose = Readonly<{
  /** The commanders a system is listed under. */
  fids: readonly string[];
  /** One of them claimed it; if not, they have only docked there. */
  claimed: boolean;
}>;

/** The commander picked, or null for all of them: also when there is only
 * one, or the one kept is not on this account. */
export function pickedCommander(
  kept: string,
  commanders: readonly HaulCommander[],
): HaulCommander | null {
  return commanders.length > 1
    ? (commanders.find((one) => one.journal_fid === kept) ?? null)
    : null;
}

export function isShown(
  fids: readonly string[],
  picked: HaulCommander | null,
): boolean {
  return picked === null || fids.includes(picked.journal_fid);
}

/** Whose a system is, in a few words; null when it is not known, or goes
 * without saying because there is only one commander. */
export function whoseText(
  { fids, claimed }: Whose,
  commanders: readonly HaulCommander[],
): string | null {
  if (commanders.length < 2) return null;
  const names = commanders
    .filter((one) => fids.includes(one.journal_fid))
    .map((one) => one.commander_name);
  if (names.length === 0) return null;
  return claimed ? names.join(' and ') : `${names.join(' and ')} docked here`;
}

/** The commanders of some builds, each once. */
export function commandersOf(
  builds: readonly { journal_fid?: string | null }[],
): string[] {
  return [...new Set(builds.flatMap(({ journal_fid }) => journal_fid ?? []))];
}

/** Whose each system is that has a claim or a construction site of the
 * member's, by its number. A system only planned is not among them. */
export function whoseSystems(
  sites: readonly {
    system_id64?: string | null;
    journal_fid?: string | null;
  }[],
  claims: readonly { system_id64: string; journal_fid?: string | null }[],
): ReadonlyMap<string, Whose> {
  const found = new Map<string, Whose>();
  for (const { system_id64: id64 } of sites)
    if (id64 && !found.has(id64))
      found.set(id64, {
        fids: commandersOf(sites.filter((site) => site.system_id64 === id64)),
        claimed: false,
      });
  for (const claim of claims)
    found.set(claim.system_id64, {
      fids: commandersOf([claim]),
      claimed: true,
    });
  return found;
}

/** Said while one commander is picked, of the systems that cannot be told
 * apart yet. */
export function notKnownText(count: number): string {
  return `${
    count === 1
      ? '1 system is only under All, because it is not known yet whose it is.'
      : `${figure(count)} systems are only under All, because it is not known yet whose they are.`
  } To find out, press Send past journals in the plugin once.`;
}
