// What the Summary shows under System stats, as Raven Colonial's system card
// has it: what the system's builds unlock, and the haul (what the planned
// builds still take, and how far along the real sites being built are).
import { figure } from '$lib/words/figures';
import type { PlanCargoV1, PlanFacilityV1 } from '$lib/api';
import type { HaulSite } from '$lib/api/client';
import { percentDone, tonnes } from '$lib/features/haul/haul';
import { planStep, type JoinedSites } from './haul-sites';
import { allTonnes } from './cargo';
import type { PlannerSite } from './model';

/**
 * The sites a view counts, by the rule Plan's check counts the system stats
 * by (`counted_sites` in apps/api/src/edfinder_api/cpe/stats.py, the port economies'
 * own): "now" is the finished sites; "after_plan" is the finished, building
 * and planned ones. A demolished site is never counted, and a planned site
 * whose step is blocked still is.
 */
export function countedSites(
  sites: readonly PlannerSite[],
  view: 'now' | 'after_plan',
): PlannerSite[] {
  return sites.filter(
    (site) =>
      site.status === 'complete' ||
      (view === 'after_plan' &&
        (site.status === 'planned' || site.status === 'building')),
  );
}

/**
 * The facility data sheet's short forms, each with the game's own words for
 * it. Only those that can mean nothing else; anything else is left as the
 * sheet writes it.
 */
export const UNLOCK_WORDS: readonly (readonly [string, string])[] = [
  ['UC', 'Universal Cartographics'],
  ['VG', 'Vista Genomics'],
  ['T1', 'Tier 1'],
  ['T2', 'Tier 2'],
  ['T3', 'Tier 3'],
];

/** An unlock in plain words: "and" for "&", and each short form of
 * `UNLOCK_WORDS`, where it stands as a word of its own, written out. */
export function plainUnlock(text: string): string {
  return UNLOCK_WORDS.reduce(
    (words, [short, long]) =>
      words.replace(new RegExp(`\\b${short}\\b`, 'g'), long),
    text.trim().replaceAll(' & ', ' and '),
  );
}

/**
 * One sheet text as the unlocks it names. The sheet puts two or three in one
 * text, with commas between them ("Military Hub, Shipyard at T1 surface
 * ports, …"), but a list of places has commas too ("Commodities at Pirate,
 * Scientific or Military Outposts"). So a part with no "at" of its own, after
 * one with an "at", is more of that one's places.
 */
export function unlockParts(text: string): string[] {
  const parts: string[] = [];
  for (const piece of text.split(',').map((part) => part.trim())) {
    if (!piece) continue;
    const last = parts.length - 1;
    if (last >= 0 && / at /.test(parts[last]) && !/ at /.test(piece))
      parts[last] = `${parts[last]}, ${piece}`;
    else parts.push(piece);
  }
  return parts;
}

/**
 * What the builds a view counts unlock for the whole system, in plain words:
 * each once, in the order of the build order. An unlock for the ports a
 * build links to strongly is not the system's, so it is left to the build's
 * own card.
 */
export function systemUnlocks(
  sites: readonly PlannerSite[],
  facilities: readonly PlanFacilityV1[],
  view: 'now' | 'after_plan',
): string[] {
  const byId = new Map(facilities.map((facility) => [facility.id, facility]));
  const found = new Set<string>();
  for (const site of countedSites(sites, view))
    for (const unlock of byId.get(site.facility_id)?.unlocks ?? [])
      if (unlock.kind === 'system')
        for (const part of unlockParts(unlock.text))
          found.add(plainUnlock(part));
  return [...found];
}

/** What the planned builds still take to build, from Plan's check: every
 * planned build, the first port included while it is only planned. Null
 * when the check sent no cargo, as an older release does. */
export function stillToHaul(
  cargo: PlanCargoV1 | null | undefined,
): { tonnes: number; builds: number } | null {
  if (!cargo) return null;
  return {
    tonnes: allTonnes(cargo),
    builds: cargo.sites.length + (cargo.first_port ? 1 : 0),
  };
}

/** "1 planned build", "24 planned builds". */
function plannedBuilds(count: number): string {
  return count === 1 ? '1 planned build' : `${figure(count)} planned builds`;
}

/** "about 715,825 t (estimate) for 24 planned builds". */
export function stillToHaulText(haul: {
  tonnes: number;
  builds: number;
}): string {
  return `about ${tonnes(haul.tonnes)} (estimate) for ${plannedBuilds(haul.builds)}`;
}

/**
 * How far along the member's real sites being built here are, from Haul:
 * each site the member has said is a step of the plan, or that has a step's
 * name, and that the game says is still being built. `percent` is how much
 * of what they take has been delivered, on average, as Haul writes a
 * site's ("62%"). Null when no such site is known.
 */
export function inGameProgress(
  realSites: readonly HaulSite[] | null | undefined,
  planSites: readonly PlannerSite[],
  joined: JoinedSites = {},
): { builds: number; percent: number } | null {
  const linked = (realSites ?? []).filter(
    (site) =>
      site.state === 'building' && planStep(site, planSites, joined) !== null,
  );
  if (linked.length === 0) return null;
  const share =
    linked.reduce((sum, site) => sum + site.progress, 0) / linked.length;
  return { builds: linked.length, percent: percentDone(share) };
}

/** "2 builds, 57% delivered on average", or for one "1 build, 90%
 * delivered". */
export function inGameProgressText(progress: {
  builds: number;
  percent: number;
}): string {
  return progress.builds === 1
    ? `1 build, ${progress.percent}% delivered`
    : `${figure(progress.builds)} builds, ${progress.percent}% delivered on average`;
}
