// The Exobiology page's words and small sums. The chances, the pay and the
// time come from the site (apps/api/src/exobiology); nothing is worked out
// again here.
import type {
  ExobiologyLastSeen,
  ExobiologyTarget,
  ExobiologyTargets,
} from '$lib/api/client';
import type { ExobiologyMark } from '$lib/persistence/storage';

/** The species the site has measured chances for. */
export const SPECIES = [
  { id: 'stratum-tectonicas', name: 'Stratum Tectonicas' },
] as const;
export const DISTANCES = [25, 50, 100] as const;
export const JUMP_RANGE_MIN = 5;
export const JUMP_RANGE_MAX = 500;
/** How many rows the list opens with. */
export const FIRST_ROWS = 15;

const wholeNumber = new Intl.NumberFormat('en-GB', {
  maximumFractionDigits: 0,
});

/** 19010800 is "19.0 M". */
export function millions(credits: number, digits = 1): string {
  return `${(credits / 1_000_000).toFixed(digits)} M`;
}

/** 0.97 is "97%". A chance is never shown as certain: nobody has looked. */
export function percent(chance: number): string {
  return `${Math.min(99, Math.round(chance * 100))}%`;
}

/** The jump range as typed; null for one the site would refuse. */
export function jumpRange(typed: string): number | null {
  const text = typed.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/u.test(text)) return null;
  const value = Number(text);
  return value >= JUMP_RANGE_MIN && value <= JUMP_RANGE_MAX ? value : null;
}

export function jumpsText(jumps: number): string {
  if (jumps === 0) return 'Here';
  return jumps === 1 ? '1 jump' : `${jumps} jumps`;
}

/** The planet's own part of its name: "A 5" of "Some System A 5". */
export function shortBody(target: ExobiologyTarget): string {
  const system = target.system.name;
  return target.body_name.startsWith(`${system} `)
    ? target.body_name.slice(system.length + 1)
    : target.body_name;
}

export type BonusBadge = Readonly<{
  text: string;
  tone: 'good' | 'fair' | 'poor';
}>;

/** The first-time bonus in a word. Only a record says whether anyone has
 * walked there; without one these are odds, and "likely" says so. */
export function bonusBadge(target: ExobiologyTarget): BonusBadge {
  if (target.walked.state === 'no')
    return { text: 'Not walked on', tone: 'good' };
  if (target.walked.state === 'yes') return { text: 'Walked on', tone: 'poor' };
  if (target.bonus.chance >= 0.9) return { text: 'Likely', tone: 'good' };
  return { text: 'Maybe', tone: 'fair' };
}

const day = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
export function onDay(when: string): string {
  return day.format(new Date(when));
}

/** Why the species is likely there, in one sentence. */
export function chanceReason(target: ExobiologyTarget, genus: string): string {
  const { basis, biological_signals: signals } = target.species;
  if (basis === 'genus_list')
    return `Someone has mapped this planet, and ${genus} is on the map.`;
  if (basis === 'signals')
    return signals === 1
      ? 'It has 1 biological signal. Most planets like this with only one have something else.'
      : `It has ${signals} biological signals. Nearly every planet like this with that many has it.`;
  return 'Nobody has counted its life yet. This is how often planets of this kind and weight have it.';
}

/** What is known of the first-time bonus, in one or two sentences. */
export function bonusReason(target: ExobiologyTarget): string {
  const { basis, measured_walked: walked, measured } = target.bonus;
  if (basis === 'not_walked_on')
    return `Nobody had walked here${target.walked.seen_at ? ` on ${onDay(target.walked.seen_at)}` : ''}.`;
  if (basis === 'walked_on')
    return `Someone has walked here${target.walked.seen_at ? `, seen ${onDay(target.walked.seen_at)}` : ''}. The bonus goes to the first to sell, so it may still be there.`;
  const sign = {
    genus_list: 'Someone has mapped this planet.',
    signals: 'Its life has been counted, so someone has been close.',
    recent_upload:
      'Someone reported another planet here in the last two years.',
    nothing_recent: 'Nobody has reported from this system in two years.',
  }[basis];
  return `An estimate: ED-Finder has no record of who has walked here. ${sign} Of ${measured} planets like that, ${walked} had been walked on.`;
}

export function starReason(target: ExobiologyTarget): string {
  const { state, star_class: star } = target.star;
  if (state === 'fits') return `Class ${star}, which suits it.`;
  return star
    ? `Class ${star}. ED-Finder cannot tell whether that suits it.`
    : 'Not known. Under a class G, A, B or O star it would not be there.';
}

/** Where the member was last seen, and how ED-Finder knows. */
export function lastSeenLine(seen: ExobiologyLastSeen, now: Date): string {
  if (!seen.seen_at) return '';
  const days = Math.floor(
    (now.getTime() - new Date(seen.seen_at).getTime()) / 86_400_000,
  );
  const when =
    days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return seen.source === 'construction_site'
    ? `The last construction site you docked at, ${when}.`
    : `From your uploaded journals, ${when}.`;
}

/** How much was searched, when that is less than was asked for. */
export function searchedLine(answer: ExobiologyTargets): string | null {
  if (answer.searched_ly >= answer.radius_ly) return null;
  return `There is so much here that the search stopped at ${answer.searched_ly} ly.`;
}

export function totalLine(answer: ExobiologyTargets): string {
  const count =
    answer.total === 1
      ? '1 target'
      : `${wholeNumber.format(answer.total)} targets`;
  const best =
    answer.total > answer.targets.length
      ? `, the best ${answer.targets.length} listed`
      : '';
  return `${count} within ${answer.radius_ly} ly of ${answer.start.name}${best}`;
}

export type Marks = Readonly<Record<string, ExobiologyMark>>;

/** The rows to show: those not marked, or all of them. */
export function openTargets(
  targets: readonly ExobiologyTarget[],
  marks: Marks,
): ExobiologyTarget[] {
  return targets.filter((target) => marks[target.body_id] === undefined);
}
