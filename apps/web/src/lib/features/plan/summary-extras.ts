// What the Summary shows under System stats, as Raven Colonial's system card
// has it: what the system's builds unlock, and the haul (what the planned
// builds still take, and how far along the real sites being built are).
import { figure } from '$lib/words/figures';
import type { PlanCargoV1, PlanFacilityV1 } from '$lib/api';
import type { HaulSite } from '$lib/api/client';
import {
  asCounted,
  percentDone,
  tonnes,
  type CountChoices,
} from '$lib/features/haul/haul';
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

/** "about 715,807 t (estimate) for 24 planned builds". */
export function stillToHaulText(haul: {
  tonnes: number;
  builds: number;
}): string {
  return `about ${tonnes(haul.tonnes)} (estimate) for ${plannedBuilds(haul.builds)}`;
}

/** The real sites being built that are steps of the plan. */
export interface InGameProgress {
  /** Those that count in Haul, how much of what they take has been delivered,
   * and what is left. */
  builds: number;
  percent: number;
  left: number;
  /** Those that do not: not read for two weeks, or unticked by the member. */
  mayBeFinished: number;
  unticked: number;
}

/**
 * How far along the member's real sites being built here are, from Haul:
 * each site the member has said is a step of the plan, or that has a step's
 * name, and that the game says is still being built. The builds, the tonnes and
 * `percent` are those of Haul for the same sites: the ones that count there, and
 * a large one weighs as much more as it takes more. Null when no such site is
 * known.
 */
export function inGameProgress(
  realSites: readonly HaulSite[] | null | undefined,
  planSites: readonly PlannerSite[],
  joined: JoinedSites = {},
  choices: CountChoices = {},
  now: Date = new Date(),
): InGameProgress | null {
  const linked = (realSites ?? []).filter(
    (site) =>
      site.state === 'building' && planStep(site, planSites, joined) !== null,
  );
  if (linked.length === 0) return null;
  const { counted, ...rest } = asCounted(linked, choices, now);
  const left = counted.reduce((sum, site) => sum + site.left_t, 0);
  // The game's share is of the tonnes, so what is left says what a site takes.
  const asked = counted.reduce(
    (sum, site) =>
      site.progress < 1 ? sum + site.left_t / (1 - site.progress) : sum,
    0,
  );
  const share =
    counted.length === 1
      ? counted[0].progress
      : asked > 0
        ? 1 - left / asked
        : 1;
  return {
    builds: counted.length,
    percent: percentDone(share),
    left,
    ...rest,
  };
}

/** "7 builds, 28% delivered, 2,942 t to go, and 10 that may be finished", or
 * "1 build that may be finished: you have not docked there for two weeks". */
export function inGameProgressText(progress: InGameProgress): string {
  const { builds, percent, left, mayBeFinished, unticked } = progress;
  const many = (count: number) =>
    count === 1 ? '1 build' : `${figure(count)} builds`;
  const off = unticked > 0 ? `${figure(unticked)} unticked in Haul` : null;
  if (builds > 0) {
    const others = [
      mayBeFinished > 0
        ? `${figure(mayBeFinished)} that may be finished`
        : null,
      off,
    ].filter(Boolean);
    return `${many(builds)}, ${percent}% delivered, ${tonnes(left)} to go${
      others.length > 0 ? `, and ${others.join(' and ')}` : ''
    }`;
  }
  if (mayBeFinished === 0) return `${many(unticked)}, unticked in Haul`;
  return `${many(mayBeFinished)} that may be finished: you have not docked there for two weeks${
    off ? `. And ${off}` : ''
  }`;
}
