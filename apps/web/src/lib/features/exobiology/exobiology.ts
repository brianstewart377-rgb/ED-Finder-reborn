// The Exobiology page's words and small sums. The chances, the pay and the
// time come from the site (apps/api/src/edfinder_api/exobiology); nothing is worked out
// again here.
import { ApiError } from '@ed-finder/api-client/core';
import { signInEnded } from '$lib/api/while-open';
import { figure, millions } from '$lib/words/figures';
import { onDay } from '$lib/words/on-day';
import type {
  ExobiologyFind,
  ExobiologyStop,
  ExobiologyTarget,
  ExobiologyTargets,
} from '$lib/api/client';
import { ago, daysAgo } from '$lib/words/ago';
import { fromArrival, isLongFlight, lightYears } from '$lib/features/haul/haul';
import type { Seen } from '$lib/features/last-seen/last-seen';
import type { ExobiologyMark } from '$lib/persistence/storage';
import { inItsWords } from '$lib/api/in-its-words';

export { millions, onDay };

/** What can be looked for (CHOICES in apps/api/src/edfinder_api/exobiology/rules.py). */
export const STRATUM = 'stratum-tectonicas';
/** The first is what the page looks for unless told otherwise. */
export const SPECIES = [
  { id: 'high-value', name: 'All high-value species' },
  { id: STRATUM, name: 'Stratum Tectonicas' },
] as const;
export const DISTANCES = [25, 50, 100] as const;
/** The furthest that can be looked. */
export const WIDEST = DISTANCES[2];
export const JUMP_RANGE_MIN = 5;
export const JUMP_RANGE_MAX = 500;
/** How many systems the list opens with. */
export const FIRST_ROWS = 15;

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

/** How far somebody jumps: as they typed it on Targets, or else their longest jump
 * lately. Null where neither is known. */
export const rangeOf = (
  typed: string,
  seen: Pick<Seen, 'longest_jump'> | null,
): number | null =>
  jumpRange(typed) ??
  (typed.trim() === '' ? (seen?.longest_jump?.ly ?? null) : null);

export const jumpsText = (jumps: number): string =>
  jumps === 1 ? '1 jump' : `${jumps} jumps`;

/** How far a target is: "3 jumps · 79 ly". `atIt`: the member is in its
 * system. `from` is said behind the way, where there is one. */
export function wayWords(
  { jumps, ly }: { jumps: number; ly: number },
  atIt: boolean,
  { between = ' · ', from = '' }: { between?: string; from?: string } = {},
): string {
  if (atIt) return 'You are at it';
  if (jumps === 0) return 'The system you searched from';
  return `${jumpsText(jumps)}${between}${lightYears(ly)}${from && ` from ${from}`}`;
}

/** What stands over the large card: the next target, or where they are. */
export const nextHeading = (here: boolean): string =>
  here ? 'You are here' : 'Next target';

/** The large key once the target's name is in the game: it marks the target done
 * and copies the one after. `here`: they are in its system, so its own name was
 * never offered. */
export const nextKeyWords = (here: boolean, another: boolean): string =>
  `Done${here ? ' here' : ''}${another ? ', copy the next' : ''}`;

/** The planet's own part of its name: "A 5" of "Some System A 5". */
export function shortBody(
  target: Pick<ExobiologyTarget, 'body_name'>,
  system: string,
): string {
  return target.body_name.startsWith(`${system} `)
    ? target.body_name.slice(system.length + 1)
    : target.body_name;
}

export type BonusBadge = Readonly<{
  text: string;
  tone: 'good' | 'fair' | 'poor';
}>;

/** What a planet that somebody has walked on still pays the bonus, how often
 * (if_walked in rules.json). */
const IF_WALKED = 0.25;

/** All that is asked of a planet for the bonus. */
type OfTheBonus = Pick<ExobiologyTarget, 'bonus' | 'walked'>;

/** Of ten planets like this one, how many nobody has walked on yet: 1 to 9, for
 * nobody knows. The other way round from what `bonusReason` says. */
export function notWalkedOn({ bonus }: Pick<OfTheBonus, 'bonus'>): number {
  const walked =
    typeof bonus.walked_share === 'number'
      ? bonus.walked_share
      : (1 - bonus.chance) / (1 - IF_WALKED);
  return 10 - Math.min(9, Math.max(1, Math.round(walked * 10)));
}

/** Of ten planets like it, so many that nobody has walked on. */
export const LIKELY_FROM = 8;
export const MAYBE_FROM = 4;

/** Whether it still pays five times as much, the first-time bonus. That hangs on
 * whether nobody has walked there yet: what a player saw, or else how often it is
 * so on planets like it, which is in the tip (`bonusReason`). */
export function bonusBadge(target: OfTheBonus, now: Date): BonusBadge {
  const { state, seen_at, visited_since } = target.walked;
  if (state === 'yes') return { text: '5 x pay: probably gone', tone: 'poor' };
  if (state === 'no' && !visited_since)
    return {
      text: seen_at
        ? `5 x pay: nobody had walked here ${daysAgo(seen_at, now)}`
        : '5 x pay: nobody has walked here',
      tone: target.bonus.chance >= 0.9 ? 'good' : 'fair',
    };
  const ofTen = notWalkedOn(target);
  // In the glossary too, which a test holds to these.
  if (ofTen >= LIKELY_FROM) return { text: '5 x pay: likely', tone: 'good' };
  if (ofTen >= MAYBE_FROM) return { text: '5 x pay: maybe', tone: 'fair' };
  return { text: '5 x pay: unlikely', tone: 'poor' };
}

/** The one thing to say of all of these, where that is an estimate and the same
 * for each: it is said once then, and not on every planet. */
export function sameForAll(
  targets: readonly ExobiologyTarget[],
  now: Date,
): string | null {
  const said = new Set(targets.map((one) => bonusBadge(one, now).text));
  const [first] = said;
  return targets.length > 2 &&
    said.size === 1 &&
    targets.every(
      ({ walked: { state, visited_since } }) =>
        state === 'unknown' || (state === 'no' && visited_since),
    )
    ? first
    : null;
}

/** "Stratum Tectonicas on D 4 and D 6" */
export function lifeOn(
  planets: readonly ExobiologyTarget[],
  system: string,
): string {
  const where = new Map<string, string[]>();
  for (const planet of planets) {
    const life = countedNames(planet);
    where.set(life, [...(where.get(life) ?? []), shortBody(planet, system)]);
  }
  return [...where]
    .map(([life, names]) => `${life} on ${listed(names, 'and')}`)
    .join('; ');
}

/** What there is at a stop, for the map, a trip and EDMC: "Stratum Tectonicas on
 * D 4 and D 6, 174 M on average". */
export const whatIsThere = (
  stop: ExobiologyStop,
  planets: readonly ExobiologyTarget[],
): string =>
  `${lifeOn(planets, stop.system.name)}, ${payInWords(stop, planets)}`;

export function listed(words: readonly string[], joiner: string): string {
  return words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} ${joiner} ${words.at(-1)}`;
}

/** How many kinds of life are named before "2 more". */
const MOST_NAMED = 3;
type Kind = ExobiologyTarget['kinds'][number];
/** A planet has one species of a kind: where several could be it, "a Recepta". */
export const kindName = ({ genus, species }: Kind): string =>
  species.length > 1 ? `a ${genus}` : species[0];

/** The life that counts towards a planet's worth, by name. */
export function countedNames({ kinds }: ExobiologyTarget): string {
  const names = kinds.map(kindName);
  return listed(
    names.length > MOST_NAMED + 1
      ? [...names.slice(0, MOST_NAMED), `${names.length - MOST_NAMED} more`]
      : names,
    'and',
  );
}

/** The same for a planet's own line: where there is more than one, each with how
 * likely it is. */
export function eachWithItsChance(target: ExobiologyTarget): string {
  const { kinds, finds, evidence } = target;
  if (kinds.length < 2 || evidence !== 'known') {
    return capital(countedNames(target));
  }
  return kinds
    .map((kind) => {
      const seen = finds.some(
        ({ genus, basis }) => genus === kind.genus && basis === 'seen',
      );
      return `${kindName(kind)} ${seen ? 'seen' : percent(kind.chance)}`;
    })
    .join(', ');
}

/** What a planet's figure stands for: its best paid, by its chance. Where that is
 * one of several of a kind, how likely one of them is there. */
export function leading({
  finds: [first],
  kinds: [kind],
}: ExobiologyTarget): ExobiologyFind {
  return kind.species.length > 1 ? { ...first, chance: kind.chance } : first;
}

export const CAN_GROW = 'Can grow';
/** How sure one species is, in a word or a figure. Only a measured chance is
 * a figure. */
export function chanceText(find: ExobiologyFind): string {
  if (find.basis === 'seen') return 'Seen there';
  if (typeof find.chance === 'number') return percent(find.chance);
  return find.basis === 'genus_list' ? 'On its map' : CAN_GROW;
}

/** What stands under "Can grow" on a planet's line. */
export function lifeText(target: ExobiologyTarget): string | null {
  if (target.evidence === 'known') return null;
  const signals = target.biological_signals ?? null;
  if (signals === null) return 'life not counted';
  return signals === 1 ? '1 life signal' : `${signals} life signals`;
}

const measuredOn = ({ measured_on: planets }: ExobiologyFind): string =>
  planets ? ` Measured on ${figure(planets, 0)} mapped planets.` : '';

/** Why the species is likely there, or can be, in a sentence or two. */
export function chanceReason(
  target: ExobiologyTarget,
  find: ExobiologyFind,
): string {
  const { basis, genus, chance } = find;
  const signals = target.biological_signals ?? null;
  if (basis === 'seen')
    return `A player logged it here${find.seen_at ? ` on ${onDay(find.seen_at)}` : ''}.`;
  if (typeof chance !== 'number') {
    const found = `Players have found it on ${figure(find.sightings ?? 0, 0)} planets of this kind.`;
    if (basis === 'genus_list')
      return `A map of this planet lists ${genus}. ${found} It could still be another ${genus}.`;
    const life =
      signals === null
        ? 'Nobody has counted the life here yet.'
        : `This one has ${signals === 1 ? '1 life signal' : `${signals} life signals`}, of a kind not known.`;
    return `${found} ${life} How often it is there has not been measured.`;
  }
  if (basis === 'genus_list') {
    const mapped = `A map of this planet lists ${genus}.`;
    // Only where several of its genus can grow on such a planet.
    return chance < 1
      ? `${mapped} Where players logged a ${genus} on planets of this kind, it was this one ${percent(chance)} of the time.`
      : mapped;
  }
  if (basis === 'signals') {
    const has = `It has ${signals} life signal${signals === 1 ? '' : 's'}.`;
    if (chance >= 0.9)
      return `${has} Nearly every planet like this with that many has it.${measuredOn(find)}`;
    return `${has} Of planets as warm as this, with that many and the same air, ${percent(chance)} have it.${measuredOn(find)}`;
  }
  return `Nobody has told of any life here. This is how often planets of this weight, warmth and air have it, by how old the last record is.${measuredOn(find)}`;
}

/** The reasons for all of a planet's species, in their order. What is the same for
 * several is said once, with the first of them. */
export function chanceReasons(target: ExobiologyTarget): string[] {
  const said = new Set<string>();
  return target.finds.map((find) => {
    const again =
      typeof find.chance === 'number' &&
      (find.basis === 'signals' || find.basis === 'gravity') &&
      said.has(find.basis);
    said.add(find.basis);
    return again ? measuredOn(find).trim() : chanceReason(target, find);
  });
}

/** What is known of the first-time bonus: in one short sentence, and what
 * lies behind it, for who wants to read how it was worked out. */
export function bonusReasonParts(target: OfTheBonus): {
  short: string;
  more: string;
  /** `more`, for where it does not stand straight after `short`. */
  alone: string;
} {
  const parts = partsOfBonusReason(target);
  return { ...parts, alone: parts.alone ?? parts.more };
}
function partsOfBonusReason(target: OfTheBonus): {
  short: string;
  more: string;
  alone?: string;
} {
  const { basis, chance } = target.bonus;
  if (basis === 'not_walked_on')
    return {
      short: `Nobody had walked here${target.walked.seen_at ? ` on ${onDay(target.walked.seen_at)}` : ''}.`,
      ...(target.walked.visited_since
        ? {
            more: 'Someone has mapped it or logged life here since, so it counts like a planet with no record.',
            alone:
              'Someone has mapped this planet or logged life on it since the record that nobody had walked here, so it counts like a planet with no record.',
          }
        : {
            more: 'That counts for a little less each day, for two years.',
            alone:
              'A record that nobody had walked here counts for a little less each day, for two years.',
          }),
    };
  if (basis === 'walked_on')
    return {
      short: `Someone has walked here${target.walked.seen_at ? `, seen ${onDay(target.walked.seen_at)}` : ''}.`,
      more: `The bonus goes to the first to sell, so it may still be there: about 1 time in ${Math.round(1 / chance)}.`,
    };
  const sign = {
    mapped: 'The game says someone has mapped this planet.',
    genus_list: 'Someone has mapped this planet or logged life on it.',
    signals: 'Its life has been counted, so someone has been close.',
    recent_upload:
      'Someone reported another planet here in the last two years.',
    nothing_recent: 'Nobody has reported from this system in two years.',
  }[basis];
  return {
    short: 'An estimate: ED-Finder has no record of who has walked here.',
    more: `${sign} ${peopleNear(target.bonus)}`,
  };
}

/** The same in one piece, for a tooltip. */
export function bonusReason(target: OfTheBonus): string {
  const { short, more } = bonusReasonParts(target);
  return `${short} ${more}`;
}

/** How many of such planets had been walked on, and how near people live, which
 * has a part in it. */
function peopleNear({
  measured_walked: walked,
  measured,
  people_ly: ly,
  walked_share: share,
}: ExobiologyTarget['bonus']): string {
  const people =
    typeof ly === 'number'
      ? `The nearest people live ${howFar(ly)} away. `
      : '';
  const known = typeof share === 'number';
  // Reckoned from all that was counted, and so no count of its own.
  if (known && typeof measured !== 'number')
    return `${people}Of planets like this one${people && ' that far from people'}, ${inTen(share)} had been walked on.`;
  const counted = `Of ${measured} planets like this one, ${walked} had been walked on.`;
  return known
    ? `${counted} ${people}That makes it ${inTen(share)} walked on here.`
    : counted;
}

/** "12 ly", "3,120 ly". */
export const howFar = (ly: number) => `${figure(Math.round(ly))} ly`;

/** "about 7 in 10", and never none or all of them. */
const inTen = (share: number) =>
  share > 0.9
    ? 'more than 9 in 10'
    : `about ${Math.max(1, Math.round(share * 10))} in 10`;

export function starReason(target: ExobiologyTarget): string {
  const { state, star_class: star } = target.star ?? {};
  if (state === 'fits') return `Class ${star}, which suits it.`;
  if (state === 'blocked')
    return `Class ${star}, under which it is hardly ever found. It was seen here all the same.`;
  return star
    ? `Class ${star}. ED-Finder cannot tell whether that suits it.`
    : 'Not known. Under the wrong star some of this would not be there.';
}

/** How ED-Finder knows where the member was last seen. */
export function lastSeenLine(
  { seen_at, source }: Pick<Seen, 'seen_at' | 'source'>,
  nowMs: number,
): string {
  if (!seen_at) return '';
  const when = ago(seen_at, nowMs);
  if (source === 'plugin') return `From the plugin, ${when}.`;
  return source === 'construction_site'
    ? `The last construction site you docked at, ${when}.`
    : `From your journals, ${when}.`;
}

/** Why a search has no answer. */
export function whyNoAnswer(cause: unknown): string {
  if (cause instanceof ApiError && cause.status === 429)
    return 'That is a lot of searches in one minute. Wait a moment, then try again.';
  return (
    inItsWords(cause) ?? 'The site could not be reached. Try again in a minute.'
  );
}

/** Why the member's journals could not be read. Trying again does not help once
 * the sign-in has ended. */
export const whyNotRead = (cause: unknown): string =>
  signInEnded(cause)
    ? 'Sign in again to read your journals.'
    : 'Your journals could not be read right now.';

/** How far out everything was looked at. */
export const lookedTo = ({
  searched_ly,
  radius_ly,
}: ExobiologyTargets): number => Math.min(searched_ly, radius_ly);

/** The site looks at no more systems than this (SYSTEMS_MAX in
 * apps/api/src/edfinder_api/exobiology/targets.py). */
const SYSTEMS_MAX = 10_000;

/** What to say where nothing was found. */
export function noneLine(answer: ExobiologyTargets): string {
  const none = `ED-Finder knows of none within ${lookedTo(answer)} ly of ${answer.start.name}`;
  if (lookedTo(answer) === answer.radius_ly)
    return canLookFurther(answer)
      ? `${none}.`
      : `${none}. Search again once you have moved on.`;
  const what =
    answer.systems_looked_at >= SYSTEMS_MAX
      ? `the nearest ${figure(SYSTEMS_MAX, 0)} systems`
      : 'the nearest planets of the right kind';
  return `${none}: there is so much here that only ${what} were looked at. Search again once you have moved on.`;
}

/** How much was searched, when that is less than was asked for. */
export function searchedLine(answer: ExobiologyTargets): string | null {
  if (answer.searched_ly >= answer.radius_ly) return null;
  return `There is so much here that the search stopped at ${answer.searched_ly} ly.`;
}

/** Whether a wider search would look at more. */
export const canLookFurther = (answer: ExobiologyTargets): boolean =>
  answer.radius_ly < WIDEST && searchedLine(answer) === null;

/** Up to here from people, planets have often been walked on (walked_shares in
 * rules.json). */
const CLOSE_TO_PEOPLE_LY = 50;

/** Whether the search is a short one and at least half of what it found lies
 * close to people: a wider one may find better. Not where that is not known, nor
 * where there was too much to look any further. */
export function betterFurtherOut(answer: ExobiologyTargets): boolean {
  const close = answer.stops.filter(({ targets }) =>
    targets.some(
      ({ bonus: { people_ly: ly } }) =>
        typeof ly === 'number' && ly <= CLOSE_TO_PEOPLE_LY,
    ),
  );
  return (
    canLookFurther(answer) &&
    close.length > 0 &&
    close.length * 2 >= answer.stops.length
  );
}

function count(number: number, word: string): string {
  return `${figure(number, 0)} ${word}${number === 1 ? '' : 's'}`;
}

export function totalLine(answer: ExobiologyTargets): string {
  const shown = answer.stops.filter(
    (stop) => unsampled(stop).length > 0,
  ).length;
  const best = answer.total_stops > shown ? `, the best ${shown} listed` : '';
  return `${count(answer.total, 'planet')} in ${count(answer.total_stops, 'system')} within ${lookedTo(answer)} ly of ${answer.start.name}${best}`;
}

/** What the species looked for pay, with and without the bonus. */
export function payRange(answer: ExobiologyTargets): {
  alone: string;
  bonus: string;
} {
  const range = (values: number[]) => {
    const [low, high] = [Math.min(...values), Math.max(...values)];
    return low === high
      ? millions(low)
      : `${millions(low)} to ${millions(high)}`;
  };
  const { species } = answer.looking_for;
  return {
    alone: range(species.map((one) => one.value_cr)),
    bonus: range(species.map((one) => one.value_with_bonus_cr)),
  };
}

export type Marks = Readonly<Record<string, ExobiologyMark>>;

/** The planets of a stop where the member has something left to sample. */
export function unsampled(stop: ExobiologyStop): ExobiologyTarget[] {
  return stop.targets.filter((target) => !target.sampled_at);
}

/** The planets of a stop that are neither marked nor sampled already. */
export function openPlanets(
  stop: ExobiologyStop,
  marks: Marks,
): ExobiologyTarget[] {
  return unsampled(stop).filter(
    (target) => marks[target.body_id] === undefined,
  );
}

/** Why a system is off the list, in a word. */
export function offTheList(stop: ExobiologyStop, marks: Marks): string {
  const left = unsampled(stop);
  if (left.length === 0) return 'Sampled';
  return left.every((target) => marks[target.body_id] === 'skip')
    ? 'Skipped'
    : 'Done';
}

/** What the box that shows the rest says. */
export function showLeftOut(marked: number, sampled: number): string {
  if (sampled === 0) return `Show the ${marked} you marked`;
  if (marked === 0) return `Show the ${sampled} you have sampled`;
  return `Show the ${marked + sampled} you marked or have sampled`;
}

/** What the planets still to do at a stop are worth together. As on the
 * site, only those as sure as the stop's best one count. */
export function worthTogether(
  stop: Pick<ExobiologyStop, 'evidence'>,
  planets: readonly ExobiologyTarget[],
): number {
  return planets
    .filter((target) => target.evidence === stop.evidence)
    .reduce((sum, target) => sum + target.pay_cr, 0);
}

/** From this chance on it is as good as sure. */
const NEAR_CERTAIN = 0.9;

/** Beside what all the life pays, the bonus with it: as EDMC says it of its next
 * target (edfinder_target.py). */
export const IF_ALL_THERE = 'with the bonus if all of it is there';
/** All the life on these planets with the first-time bonus: what stands on each
 * planet's own line, and in EDMC, together. */
export const allWithBonus = (planets: readonly ExobiologyTarget[]): number =>
  planets.reduce((sum, one) => sum + paysOf(one).most_with_bonus_cr, 0);

/** The same on a page, where there is no room for that and a tip beside it. */
export const AT_BEST = 'at best';

/** What a stop pays as its card has it. First what the list goes by, where there is
 * one; then the two sums, and the time that the first is made of. Each planet's own
 * sums are in its panel. */
export function stopPays(
  stop: ExobiologyStop,
  planets: readonly ExobiologyTarget[],
): {
  hour: string | null;
  sums: { text: string; label: string }[];
  minutes: number | null;
} {
  const known = perHour(stop, planets);
  return {
    hour: known ? millions(stop.cr_per_hour, 0) : null,
    sums: payFigures(stop, planets).map(({ text, label }) => ({
      text,
      label: label === IF_ALL_THERE ? AT_BEST : label,
    })),
    minutes: known ? stop.minutes : null,
  };
}

/** What a stop pays, as figures with what each is: 37 M "on average", which has the
 * chance of it all in it, and 104 M "with the bonus if all of it is there". */
export function payFigures(
  stop: ExobiologyStop,
  planets: readonly ExobiologyTarget[],
): { text: string; label: string }[] {
  return [
    ...(stop.evidence === 'known'
      ? [
          {
            text: millions(worthTogether(stop, planets), 0),
            label: 'on average',
          },
        ]
      : []),
    { text: millions(allWithBonus(planets), 0), label: IF_ALL_THERE },
  ];
}

/** The same in a line: "37 M on average, 104 M with the bonus if all of it is there". */
export function payInWords(
  stop: ExobiologyStop,
  planets: readonly ExobiologyTarget[],
): string {
  return payFigures(stop, planets)
    .map(({ text, label }) => `${text} ${label}`)
    .join(', ');
}

/** A sum in millions as EDMC has it: "104", "7.9", "4". */
function inMillions(credits: number): string {
  return figure(credits / 1_000_000, credits >= 9_950_000 ? 0 : 1);
}

/** Two sums no further apart than this are one figure. */
const ALIKE = 1.15;

/** What a planet pays, from and to: without the first-time bonus, and with it. */
export type Pays = NonNullable<ExobiologyTarget['all_life']>;

/** "21 M, or 104 M with the bonus", and "26 to 30 M, or 130 to 150 M with the bonus"
 * where it can be several sums. EDMC says it in the same words (edfinder_life.py). */
export function paysInWords(pays: Pays, bonusGone = false): string {
  const from = (least: number, most: number) =>
    `${most > least * ALIKE ? `${inMillions(least)} to ` : ''}${inMillions(most)} M`;
  const alone = from(pays.least_cr, pays.most_cr);
  return bonusGone
    ? alone
    : `${alone}, or ${from(pays.least_with_bonus_cr, pays.most_with_bonus_cr)} with the bonus`;
}

/** What all the life on a planet pays. Where nobody has counted it, it is what is
 * looked for: from the surest kind of it alone, to all of it. */
export function paysOf({
  all_life: all,
  finds,
  kinds,
}: ExobiologyTarget): Pays {
  const lookedFor = kinds
    .toSorted((one, other) => other.chance - one.chance)
    .map(({ genus }) =>
      finds
        .filter((find) => find.counted && find.genus === genus)
        .reduce((one, other) => (other.value_cr > one.value_cr ? other : one)),
    );
  const sum = (what: 'value_cr' | 'value_with_bonus_cr') =>
    lookedFor.reduce((sum, find) => sum + find[what], 0);
  return {
    least_cr: all?.least_cr ?? lookedFor[0].value_cr,
    least_with_bonus_cr:
      all?.least_with_bonus_cr ?? lookedFor[0].value_with_bonus_cr,
    // What is looked for may be there, however few planets like it had it.
    most_cr: Math.max(all?.most_cr ?? 0, sum('value_cr')),
    most_with_bonus_cr: Math.max(
      all?.most_with_bonus_cr ?? 0,
      sum('value_with_bonus_cr'),
    ),
  };
}

/** The same in words, to stand beside its chance. */
export const planetPay = (planet: ExobiologyTarget): string =>
  paysInWords(paysOf(planet));

/** "37,885 ls from the star", for a planet that is far out; else null. */
export function farOut({
  distance_to_arrival_ls: ls,
}: ExobiologyTarget): string | null {
  return isLongFlight(ls) ? fromArrival(ls) : null;
}

/** Whether there is a pay for each hour: only where a species is known. */
export const perHour = (
  stop: ExobiologyStop,
  planets: readonly ExobiologyTarget[],
): boolean => stop.evidence === 'known' && planets.length > 0;

/** How sure the surest of these planets is: seen there, else the best measured
 * chance, else its genus on a map. The first of them where nothing is known. */
export function surest(
  planets: readonly ExobiologyTarget[],
): ExobiologyTarget | null {
  const sure = (planet: ExobiologyTarget): number => {
    const { basis, chance } = leading(planet);
    if (basis === 'seen') return 2;
    if (typeof chance === 'number') return chance;
    return basis === 'genus_list' ? 0.5 : 0;
  };
  return planets.reduce<ExobiologyTarget | null>(
    (best, one) => (best && sure(best) >= sure(one) ? best : one),
    null,
  );
}

/** The best chance among planets, for a gauge; null where one is certain, or
 * nothing measured is the best there is. */
export function bestChance(
  planets: readonly ExobiologyTarget[],
): { chance: number; text: string } | null {
  const planet = surest(planets);
  const find = planet && leading(planet);
  return find && find.basis !== 'seen' && typeof find.chance === 'number'
    ? { chance: find.chance, text: chanceText(find) }
    : null;
}

/** The stops that lead the rest in one thing, to look at first. */
export function leadingStops(
  stops: readonly {
    stop: ExobiologyStop;
    open: readonly ExobiologyTarget[];
  }[],
): { what: string; name: string; figure: string; id: string }[] {
  if (stops.length < 3) return [];
  const lead = (
    what: string,
    among: typeof stops,
    value: (one: (typeof stops)[number]) => number,
    text: (one: (typeof stops)[number]) => string,
  ) => {
    if (new Set(among.map(value)).size < 2) return [];
    const top = among.reduce((a, b) => (value(b) > value(a) ? b : a));
    return [
      {
        what,
        name: top.stop.system.name,
        figure: text(top),
        id: top.stop.system.id64,
      },
    ];
  };
  const known = stops.filter(({ stop }) => stop.evidence === 'known');
  return [
    ...lead(
      'Pays most',
      known,
      ({ stop, open }) => worthTogether(stop, open),
      ({ stop, open }) => millions(worthTogether(stop, open), 0),
    ),
    ...lead(
      'Best chance',
      stops.filter(({ open }) => bestChance(open) !== null),
      ({ open }) => bestChance(open)!.chance,
      ({ open }) => bestChance(open)!.text,
    ),
    ...lead(
      'Nearest',
      stops.filter(({ stop }) => stop.jumps > 0),
      ({ stop }) => -stop.distance_ly,
      ({ stop }) => `${figure(stop.distance_ly, 1)} ly`,
    ),
  ];
}

/** Under water vapour nearly every planet has five signals or more, and it takes
 * a map to tell whose they are. */
export function waterInTheAir(target: ExobiologyTarget): boolean {
  return /\bwater\b/i.test(target.atmosphere);
}

/** What the number of life signals says of Stratum on a planet where nobody has
 * counted them, by the site's own table (rules.json). Null where the number does not
 * tell, and in a list from before the site said it. */
export function whatSignalsSay(target: ExobiologyTarget): string | null {
  const from = target.land_from_signals;
  if (
    !from ||
    target.finds[0].species_id !== STRATUM ||
    typeof target.finds[0].chance !== 'number' ||
    waterInTheAir(target)
  )
    return null;
  if (from === 1)
    return '1 is enough: Stratum is nearly always there. With none, move on.';
  return `With ${from} or more Stratum is very likely there. With ${from - 1} the chance is ${percent(target.chance_with_one_fewer ?? 0)}${from === 2 ? '. With none, move on.' : ', and with fewer it is less.'}`;
}

/** What to look at before landing on a planet, short enough to read beside
 * the game. */
export function whatToCheck(target: ExobiologyTarget): string {
  const counted = target.finds.filter((find) => find.counted);
  const first = leading(target);
  const signals = target.biological_signals ?? null;
  const land =
    target.landing === 'old_record' ? 'check you can land, then ' : '';
  if (first.basis === 'seen')
    return `${land}land. ${first.name} was seen there.`;
  if (first.basis === 'genus_list') {
    const genera = [
      ...new Set(
        counted
          .filter((find) => find.basis === 'genus_list')
          .map((find) => find.genus),
      ),
    ];
    return `${land}land. ${listed(genera, 'and')} ${genera.length === 1 ? 'is' : 'are'} on its map.`;
  }
  if (typeof first.chance === 'number') {
    const stratum = first.species_id === STRATUM;
    if (signals === null && whatSignalsSay(target))
      return target.land_from_signals === 1
        ? `${land}land if it has life.`
        : `${land}land if it has ${target.land_from_signals} or more life signals.`;
    if (first.chance >= NEAR_CERTAIN && !(stratum && signals === null))
      return signals === null
        ? `${land}land if it has life.`
        : `${land}land. It has ${signals === 1 ? '1 life signal' : `${signals} life signals`}.`;
    if (signals !== null && signals > 1 && first.chance >= 0.5)
      return `${land}land. It has ${signals} life signals.`;
  }
  const genera = listed(
    [...new Set(target.finds.map((find) => find.genus))],
    'or',
  );
  const where =
    target.geological_signals !== 0 &&
    target.finds.every((find) => find.grows_on === 'fumaroles')
      ? ' at a geological site'
      : '';
  return signals === null
    ? `${land}if it has life, map it, and land${where} for ${genera}.`
    : `${land}map it, and land${where} for ${genera}.`;
}

const capital = (words: string): string =>
  words.charAt(0).toUpperCase() + words.slice(1);

/** What to look for on a planet, and then what to do: "Fumerola Extremus 99%,
 * Osseus Discus 45%. Land. It has 4 life signals." `named` is false where all of
 * the list is about one species, which goes without saying. */
export const whatToDo = (target: ExobiologyTarget, named: boolean): string =>
  named
    ? `${eachWithItsChance(target)}. ${capital(whatToCheck(target))}`
    : whatToCheck(target);
