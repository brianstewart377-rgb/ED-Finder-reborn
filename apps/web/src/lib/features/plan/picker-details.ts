// What the facility picker says about each facility beside its name, in
// words, from the catalogue and the plan: the economy it gives, its largest
// landing pad, what it adds to the system's stats, what it unlocks, whether
// the plan already has what it needs first, and whether the plan has the
// points for it (from the server's check of the plan with it added).
import type { PlanFacilityV1, PlanStepV1 } from '$lib/api';
import { economyColour, economyWords } from './economy-presentation';
import { facilityKind, facilityName } from './facility-names';
import type { PlannerSite } from './model';
import { needsMorePoints, pointsShort } from './presentation';
import { STAT_ROWS, signedStat } from './stats-presentation';

export interface FacilityEconomy {
  /** The economy's catalogue name, for its colour: "HighTech", "Colony". */
  name: string;
  colour: string;
  /** "High Tech", or "Takes the body's economies" for a colony port. */
  words: string;
}

/**
 * The economy a facility gives out. A colony port (the catalogue's "Colony")
 * has none of its own: it takes the economies of the body it is on. Nothing
 * for a facility that gives no economy.
 */
export function facilityEconomy(
  facility: PlanFacilityV1,
): FacilityEconomy | null {
  if (facility.is_colony_port || facility.economy === 'Colony')
    return {
      name: 'Colony',
      colour: economyColour('Colony'),
      words: "Takes the body's economies",
    };
  if (!facility.economy) return null;
  return {
    name: facility.economy,
    colour: economyColour(facility.economy),
    words: economyWords(facility.economy),
  };
}

const PAD_WORDS: Readonly<Record<string, string>> = {
  S: 'Small',
  M: 'Medium',
  L: 'Large',
};

export interface FacilityPad {
  /** As the catalogue gives it: "L", or "S/L" for a choice of pads. */
  short: string;
  /** "Large", "Small or Large". */
  words: string;
  /** "Largest landing pad: Large". */
  title: string;
}

/** The largest landing pad, or nothing where the catalogue gives none. */
export function facilityPad(facility: PlanFacilityV1): FacilityPad | null {
  const short = facility.pad_size?.trim();
  if (!short) return null;
  const words = short
    .split('/')
    .map((size) => PAD_WORDS[size] ?? size)
    .join(' or ');
  return { short, words, title: `Largest landing pad: ${words}` };
}

/**
 * Shorter names for the row, where the Summary's full names would not fit
 * beside a facility's economy in the picker. Only "level" is left off: a
 * cut word ("Living", "Dev") reads as a different stat. Screen readers, the
 * row's title and the preview keep the full names.
 */
export const STAT_SHORT: Readonly<
  Record<(typeof STAT_ROWS)[number][0], string>
> = {
  security: 'Security',
  tech_level: 'Tech',
  wealth: 'Wealth',
  standard_of_living: 'Standard of living',
  development_level: 'Development',
};

export interface FacilityStat {
  key: (typeof STAT_ROWS)[number][0];
  /** The page's name for it: "Standard of living". */
  name: string;
  /** The name the row shows: "Development". */
  short: string;
  /** "+7", "−2" (a true minus sign) or "0". */
  value: string;
}

/** All five stats, in the Summary's order, 0 where the catalogue has none. */
export function facilityStats(facility: PlanFacilityV1): FacilityStat[] {
  return STAT_ROWS.map(([key, name]) => ({
    key,
    name,
    short: STAT_SHORT[key],
    value: signedStat(facility.stats?.[key] ?? 0),
  }));
}

/** Only the stats it changes, for the row. */
export function changedStats(facility: PlanFacilityV1): FacilityStat[] {
  return facilityStats(facility).filter((stat) => stat.value !== '0');
}

/** "Security −2 · Standard of living +7": full names, for screen readers. */
export function statWords(stats: readonly FacilityStat[]): string {
  return stats.map((stat) => `${stat.name} ${stat.value}`).join(' · ');
}

/** "Security −2 · Development +7": the row's shorter names. */
export function statShortWords(stats: readonly FacilityStat[]): string {
  return stats.map((stat) => `${stat.short} ${stat.value}`).join(' · ');
}

export const UNLOCK_KIND_WORDS: Readonly<
  Record<NonNullable<PlanFacilityV1['unlocks']>[number]['kind'], string>
> = {
  system: 'For the whole system',
  strong_link: 'For ports it links to strongly',
};

/** What it unlocks, each with its kind in words; the texts are the sheet's. */
export function facilityUnlocks(
  facility: PlanFacilityV1,
): { kind: string; text: string }[] {
  return (facility.unlocks ?? []).map((unlock) => ({
    kind: UNLOCK_KIND_WORDS[unlock.kind] ?? unlock.kind,
    text: unlock.text,
  }));
}

/** "a Relay Station", "an Agriculture settlement". */
function withArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
}

/**
 * One group of a prerequisite in words. A single facility goes by its name
 * ("Relay Station", "Military installation"). A group of one kind whose names
 * start the same ("Military T1 M", "Military T1 S", "Military T2 L") goes by
 * that start and the kind: "Military settlement". Anything else is each
 * name, joined by "or".
 */
export function requirementName(
  group: readonly string[],
  facilities: readonly PlanFacilityV1[],
): string {
  const members = group.map((id) => facilities.find((item) => item.id === id));
  const names = members.map((member, index) =>
    member ? facilityName(member, facilities) : group[index],
  );
  if (members.length < 2 || !members.every((member) => member))
    return names.join(' or ');
  const known = members as PlanFacilityV1[];
  const kinds = new Set(known.map(facilityKind));
  const words = known.map((member) => member.name.split(' '));
  const start: string[] = [];
  for (const [index, word] of words[0].entries()) {
    if (!words.every((other) => other[index] === word)) break;
    start.push(word);
  }
  return kinds.size === 1 && start.length
    ? `${start.join(' ')} ${[...kinds][0]}`
    : names.join(' or ');
}

export interface PrerequisiteState {
  name: string;
  /** met: the plan has one. blocked: it has one, but that step is blocked
   * and so does not count. missing: it has none. */
  state: 'met' | 'blocked' | 'missing';
  text: string;
}

/**
 * Each group of a facility's prerequisite, checked against the plan: every
 * group must hold, and any facility in a group will do. A site counts unless
 * it is demolished, or the server's check of the plan found its step
 * blocked (the engine does not count a blocked step: `cpe/budget.py`).
 * A new facility goes at the end of the plan, so every site is before it.
 */
export function prerequisiteStates(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
  sites: readonly PlannerSite[],
  blockedSiteIds: readonly string[] = [],
): PrerequisiteState[] {
  return facility.prerequisites.map((group) => {
    const name = requirementName(group, facilities);
    const matching = sites.filter(
      (site) =>
        site.status !== 'demolished' && group.includes(site.facility_id),
    );
    if (matching.some((site) => !blockedSiteIds.includes(site.site_id)))
      return { name, state: 'met', text: `Has ${withArticle(name)}` };
    if (matching.length)
      return {
        name,
        state: 'blocked',
        text: `Needs ${withArticle(name)} first (the one in the plan is blocked)`,
      };
    return {
      name,
      state: 'missing',
      text: `Needs ${withArticle(name)} first`,
    };
  });
}

/** The plan's own steps that the server's check found blocked. */
export function blockedSteps(
  steps: readonly PlanStepV1[],
  exceptSiteId: string,
): string[] {
  return steps
    .filter(
      (step) => step.site_id !== exceptSiteId && step.result === 'BLOCKED',
    )
    .map((step) => step.site_id);
}

/** "Needs 1 more Tier 2 point", where the server blocked the step for it. */
export function pointsWarnings(step: PlanStepV1 | undefined): string[] {
  if (step?.result !== 'BLOCKED') return [];
  return ([2, 3] as const).flatMap((tier) => {
    const short = pointsShort(step, tier);
    return short === null ? [] : [needsMorePoints(short, tier)];
  });
}

/** Where it can be built, in words. */
export function allowedLocationWords(facility: PlanFacilityV1): string {
  const allowed = facility.allowed_location.toLowerCase();
  if (allowed.includes('surface')) return 'Surface, on a landable body';
  if (allowed.includes('ring'))
    return 'Orbital, around a ringed body or in an asteroid belt';
  // A star's asteroid belt takes only an asteroid base (locations.ts).
  return 'Orbital, not in an asteroid belt';
}

/** Catalogue categories that only repeat the kind. */
const KIND_CATEGORIES = new Set(['port', 'installation', 'hub', 'settlement']);

/**
 * "Installation (High Tech)", "Starport": its kind, and the catalogue's
 * category in words where that says more than the kind.
 */
export function facilityTypeWords(facility: PlanFacilityV1): string {
  const kind = facilityKind(facility);
  const kindWords = `${kind[0].toUpperCase()}${kind.slice(1)}`;
  const category = facility.category.toLowerCase();
  if (!category || category === kind || KIND_CATEGORIES.has(category))
    return kindWords;
  const categoryWords =
    category === 'hightech'
      ? 'High Tech'
      : category
          .split('_')
          .map((word) => `${word[0].toUpperCase()}${word.slice(1)}`)
          .join(' ');
  return `${kindWords} (${categoryWords})`;
}
