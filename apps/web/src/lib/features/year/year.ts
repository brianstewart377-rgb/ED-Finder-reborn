// "Your 2026" in words: which year or month is open, and what its figures say.
import type { JournalYear } from '$lib/api/client';
import { counted, credits } from '$lib/features/exobiology/my-samples';
import { dayInWords } from '$lib/galaxy-map/flight-log';
import { figure, LANGUAGE } from '$lib/words/figures';
import { andOnACarrier, madeByACarrier } from '$lib/words/on-a-carrier';

const monthName = new Intl.DateTimeFormat(LANGUAGE, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "2026", or "December 2026". */
export const periodName = (period: string): string =>
  period.length === 4
    ? period
    : monthName.format(new Date(`${period}-01T00:00:00Z`));

/** The period an address asks for; anything else is none. */
export const askedFor = (text: string | null): string | null =>
  text && /^20[1-9]\d(-(0[1-9]|1[0-2]))?$/u.test(text) ? text : null;

/** For the box: the years first, then the months, each the newest first. The one
 * that is open is always there. */
export function periodChoices(
  periods: readonly string[],
  open: string,
): { value: string; text: string }[] {
  const all = [...new Set([...periods, open])].sort().reverse();
  return [
    ...all.filter((one) => one.length === 4),
    ...all.filter((one) => one.length > 4),
  ].map((value) => ({ value, text: periodName(value) }));
}

const inFull = (day: string) =>
  dayInWords(day, { day: 'numeric', month: 'long', year: 'numeric' });
export const weekday = (day: string): string =>
  dayInWords(day, { weekday: 'long', day: 'numeric', month: 'long' });

/** "30 November to 20 December 2026" */
export function spanWords(first: string, last: string): string {
  if (first === last) return inFull(first);
  const alike = first.slice(0, 7) === last.slice(0, 7);
  const start =
    first.slice(0, 4) === last.slice(0, 4)
      ? dayInWords(first, {
          day: 'numeric',
          ...(alike ? {} : { month: 'long' }),
        })
      : inFull(first);
  return `${start} to ${inFull(last)}`;
}

/** Under the title: which days it is of. */
export const factsLine = (told: JournalYear): string =>
  told.first_day && told.last_day
    ? `${spanWords(told.first_day, told.last_day)} · ${counted(told.days_flown, 'day')} flown`
    : '';

/** From Sol to Sagittarius A*, in light years. */
const TO_THE_MIDDLE = 25_900;
/** How far that is. Nothing for a few evenings. */
export function howFar(lightYears: number): string | null {
  const times = lightYears / TO_THE_MIDDLE;
  const way = 'the way from Sol to the middle of the galaxy';
  if (times >= 1.05) return `${figure(times, 1)} times ${way}`;
  if (times >= 0.95) return `All ${way}`;
  return times >= 0.1 ? `${Math.round(times * 100)}% of ${way}` : null;
}

export type Figure = Readonly<{ label: string; value: number; note?: string }>;

/** The large figure: how far they flew, with what a carrier carried them under it.
 * Where they flew nowhere and a carrier did, that is the figure. */
export function leadOf(told: JournalYear): Figure {
  if (!told.light_years && told.carried_ly)
    return {
      label: 'Light years on a carrier',
      value: told.carried_ly,
      note: `In ${counted(told.carrier_jumps, 'jump')}`,
    };
  const notes = [
    howFar(told.light_years),
    andOnACarrier(told.carried_ly),
  ].filter((one) => one);
  return {
    label: 'Light years flown',
    value: told.light_years,
    note: notes.length > 1 ? `${notes.join('. ')}.` : (notes[0] ?? undefined),
  };
}

/** The best day in a line: its samples, or how far they flew. */
export function bestLine(best: NonNullable<JournalYear['best_day']>): string {
  return best.samples
    ? `${counted(best.samples, 'sample')} worth ${best.worth_is_least ? 'at least ' : ''}${credits(best.worth_cr)}`
    : `${figure(best.light_years)} light years in ${counted(best.jumps, 'jump')}`;
}

/** The figures beside the light years, those that are something. */
export function figuresOf(told: JournalYear): Figure[] {
  const all: Figure[] = [
    {
      label: 'First to walk there',
      value: told.walked_first,
      note:
        told.walked_unknown > 0
          ? `Worlds. Of ${figure(told.walked_unknown)} more the game did not say.`
          : 'Worlds nobody had walked on',
    },
    {
      label: 'First to find',
      value: told.first_discoveries,
      note: 'Stars, planets and moons',
    },
    {
      label: 'Systems',
      value: told.systems,
      note: [`In ${counted(told.jumps, 'jump')}`, madeByACarrier(told)]
        .filter((one) => one)
        .join(', '),
    },
    {
      label: 'Samples of life',
      value: told.samples,
      note: `On ${counted(told.sampled_on, 'planet')}`,
    },
  ];
  return all.filter(({ value }) => value > 0);
}
