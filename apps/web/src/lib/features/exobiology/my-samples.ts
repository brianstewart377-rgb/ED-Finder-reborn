// The words and the shapes of "My samples". Every sum comes from the site
// (apps/api/src/edfinder_api/exobiology/my_samples.py); the only one made here is that of
// the months the chart shows.
import { counted, figure, LANGUAGE } from '$lib/words/figures';
import type {
  ExobiologyElsewhere,
  ExobiologyHolding,
  ExobiologyIncome,
  ExobiologyOlder,
  ExobiologySample,
  ExobiologyUnseen,
} from '$lib/api/client';
import { ago } from '$lib/words/ago';
import { atTime } from './as-of';
import { millions, onDay } from './exobiology';

export { counted };

/** How many samples the list opens with. */
export const FIRST_SAMPLES = 12;
/** How many months the chart shows; the table has them all. */
export const CHART_MONTHS = 12;

/** Less than this on board is not worth a large figure, nor a flight to sell it:
 * a planet's worth is many millions. */
export const WORTH_SELLING = 1_000_000;

/** Something on board is not in the sum, so that is the least they lose: scans
 * that are not all added up, a sample without a price, what may be sold. */
export function moreThanTheSum(holding: ExobiologyHolding): boolean {
  return (
    (holding.older ?? []).length > 0 ||
    !holding.scans?.complete ||
    holding.samples_without_price > 0
  );
}

/** Enough for a large figure and the way to a place to sell. A small sum that
 * is not all of it is no small one: the member with the most scans has it. */
export function worthSelling(holding: ExobiologyHolding): boolean {
  return (
    holding.total_cr >= WORTH_SELLING ||
    (holding.total_cr > 0 && moreThanTheSum(holding))
  );
}

/** What one of several commanders carries, in a few words. */
export function carries(holding: ExobiologyHolding): string {
  if (worthSelling(holding))
    return `${moreThanTheSum(holding) ? 'at least ' : ''}${credits(holding.total_cr)}`;
  return moreThanTheSum(holding) ? 'not known' : 'nothing worth selling';
}

/** 120186433 is "120 M", 2981833 "3.0 M", 65018 "65,018". */
export function credits(amount: number): string {
  if (amount < 100_000) return figure(amount, 0);
  return millions(amount, amount < 99_950_000 ? 1 : 0);
}

/** The same where it stands first on a page, written out: 120186433 is "120" and
 * "million credits". */
export function inFull(amount: number): { figure: string; unit: string } {
  const [figure, millions] = credits(amount).split(' ');
  return { figure, unit: millions ? 'million credits' : 'credits' };
}

/** "Not sold yet", "not sold, as far as we know", or "still not sold on 21 December,
 * 20:00": without "still" that would be a day on which nothing was sold. `old` is
 * what as-of.ts says of a figure that is not today's. */
export const notSold = (old: string | null): string =>
  old === null
    ? 'not sold yet'
    : `${/^ on /u.test(old) ? 'still ' : ''}not sold${old}`;

/** How fresh it is, and what that means. `now`: the time, where the figures are
 * today's. */
export function freshLine(
  holding: ExobiologyHolding,
  now: Date | null = null,
): string {
  return holding.read_to
    ? `From your journals, up to ${now ? ago(holding.read_to, now.valueOf()) : onDay(holding.read_to)}`
    : 'ED-Finder has no journals of this commander yet.';
}

/** What may be sold or lost already, and why it is in no sum: it was on board
 * before a hole in the journals, or a sale left it out, or the game counted
 * some of it as sold where no sale is known. */
export function olderLine(older: ExobiologyOlder, now: Date): string {
  const samples = counted(older.samples_total, 'older sample');
  if (older.why === 'not_in_sale' && older.at)
    return `${samples}, ${credits(older.worth_cr)}, ${older.samples_total === 1 ? 'was' : 'were'} not in ${older.commander ? `${older.commander}’s` : 'your'} sale of ${atTime(older.at, now)}. ${older.samples_total === 1 ? 'It' : 'They'} may be sold or lost on another PC.`;
  if (older.why === 'sold_elsewhere' && older.at)
    return `${older.commander ?? 'You'} sold ${figure(older.sold ?? 0, 0)} of these ${counted(older.samples_total, 'sample')} elsewhere before ${atTime(older.at, now)}. Which ${older.sold === 1 ? 'one' : 'ones'} is not known, so none is in the sum.`;
  const what = [
    ...(older.samples_total > 0
      ? [counted(older.samples_total, 'older sample')]
      : []),
    ...(older.bodies > 0
      ? [
          older.samples_total > 0
            ? counted(older.bodies, 'scanned body', 'scanned bodies')
            : counted(
                older.bodies,
                'older scanned body',
                'older scanned bodies',
              ),
        ]
      : []),
  ].join(' and ');
  const whose = older.commander ? `${older.commander}’s` : 'your';
  const when =
    older.hole_from && older.hole_to
      ? `, from ${atTime(older.hole_from, now)} to ${atTime(older.hole_to, now)}`
      : '';
  return `${what}, ${credits(older.worth_cr)}, may be sold or lost: part of ${whose} journals is missing${when}.`;
}

/** The heading over those samples in the list. */
export function olderHeading(older: readonly ExobiologyOlder[]): string {
  const why = new Set(older.map((one) => one.why ?? 'hole'));
  if (why.size !== 1) return 'Sold or lost, perhaps';
  if (why.has('not_in_sale'))
    return 'Not in your last sale: sold or lost, perhaps';
  if (why.has('sold_elsewhere'))
    return 'Some of these were sold elsewhere: which is not known';
  return 'From before the part that is missing: sold or lost, perhaps';
}

/** The same in one line, for Home. */
export function olderInShort(older: readonly ExobiologyOlder[]): string {
  const samples = counted(
    older.reduce((sum, one) => sum + one.samples_total, 0),
    'older sample',
  );
  return older.every((one) => (one.why ?? 'hole') === 'hole')
    ? `${samples} may be sold or lost: part of your journals is missing.`
    : `${samples} may be sold or lost on another PC.`;
}

/** What the game's own count took off the board: sold or lost on a PC that
 * sent nothing of it. */
export function goneElsewhereLine(
  gone: ExobiologyElsewhere,
  now: Date,
): string {
  const who = gone.commander ?? 'You';
  const their = gone.commander ? 'their' : 'your';
  const before = `before ${atTime(gone.at, now)}`;
  const here = `${counted(gone.samples, 'sample')} ${who === 'You' ? 'you' : 'they'} had here`;
  if (gone.sold === 0)
    return `${who} lost ${their} ship elsewhere ${before}, and the ${here} with it.`;
  const sold = `${who} sold ${counted(gone.sold, 'sample')}${gone.paid_cr ? ` for ${credits(gone.paid_cr)}` : ''} elsewhere`;
  return gone.ship_lost
    ? `${sold} and lost ${their} ship ${before}. The ${here} ${gone.samples === 1 ? 'is' : 'are'} off the board.`
    : `${sold} ${before}. The ${here} ${gone.samples === 1 ? 'is' : 'are'} off the board.`;
}

/** Samples that were sold and never seen here, and when they are from. */
export function unseenLine(unseen: ExobiologyUnseen, now: Date): string {
  const { commander, samples, sold_at, hole_from, hole_to } = unseen;
  const said = `At least ${counted(samples, 'sample')} ${commander ?? 'you'} sold on ${atTime(sold_at, now)} ${samples === 1 ? 'is' : 'are'} not in ${commander ? 'their' : 'your'} journals here.`;
  return hole_from && hole_to
    ? `${said} Likely missing: ${atTime(hole_from, now)} to ${atTime(hole_to, now)}.`
    : said;
}

/** A part of the journals that is missing, by what tells of it. */
export type MissingPart = ExobiologyOlder | ExobiologyUnseen;

/** The same part in a newer answer; undefined once it is filled in. */
export function stillMissing(
  part: MissingPart,
  holding: ExobiologyHolding | undefined,
): MissingPart | undefined {
  return 'sold_at' in part
    ? holding?.unseen?.find((one) => one.sold_at === part.sold_at)
    : holding?.older?.find(
        (one) => one.hole_from && one.hole_from === part.hole_from,
      );
}

/** The game has written the sample down as done. An answer from before the
 * site said so (a page a moment newer than its API) goes by the three scans. */
export const isFinished = (sample: ExobiologySample): boolean =>
  (sample as { finished?: boolean }).finished ?? sample.scans === 3;

/** The planet's own part of its name. */
export function placeOf(sample: ExobiologySample): {
  system: string;
  planet: string;
} {
  const system = sample.system_name ?? `System number ${sample.system_id64}`;
  const body = sample.body_name;
  if (!body) return { system, planet: 'planet not named in your journals' };
  if (body === sample.system_name) return { system, planet: '' };
  return {
    system,
    planet: body.startsWith(`${system} `)
      ? `Planet ${body.slice(system.length + 1)}`
      : body,
  };
}

/** What is still to be done for one that was begun, for EDMC: "Planet A 4: 2 more
 *  samples of Stratum Tectonicas". */
export function restOf(sample: ExobiologySample): string {
  const { planet } = placeOf(sample);
  const left = 3 - sample.scans;
  const what =
    left > 0
      ? `${left} more ${left === 1 ? 'sample' : 'samples'} of ${sample.name}`
      : `all 3 samples of ${sample.name} taken, not analysed yet`;
  return sample.body_name && planet ? `${planet}: ${what}` : what;
}

/** What a sample is worth, and why, in two short parts. */
export function worthOf(sample: ExobiologySample): {
  amount: string;
  why: string;
} {
  const { value_cr: value, value_with_bonus_cr: withBonus } = sample;
  if (typeof value !== 'number' || typeof withBonus !== 'number')
    return { amount: 'Not known', why: 'not in the sum' };
  if (!isFinished(sample))
    return {
      amount: 'Nothing yet',
      why: `${credits(sample.bonus === 'yes' ? withBonus : value)} once finished`,
    };
  return {
    amount: credits(sample.worth_cr),
    why: {
      yes: 'with the first-time bonus',
      no: 'no bonus left',
      unknown: `or ${credits(withBonus)} with the bonus`,
    }[sample.bonus],
  };
}

/** ", 2 with the bonus, 3 that may pay it": of the samples in the sum, those
 * counted with the bonus and those counted without it that may still have it. */
export function bonusWords(holding: ExobiologyHolding): string {
  const { samples_with_bonus: sure, samples_bonus_unknown: open } = holding;
  return [
    ...(sure > 0 ? [`, ${figure(sure, 0)} with the bonus`] : []),
    ...(open > 0
      ? [`, ${figure(open, 0)} that may pay ${sure > 0 ? 'it' : 'the bonus'}`]
      : []),
  ].join('');
}

export type Month = Readonly<{
  /** "2026-01" */
  key: string;
  /** "Jan" */
  short: string;
  /** "January 2026" */
  long: string;
  samples: number;
  scans: number;
}>;

const name = (style: 'short' | 'long') =>
  new Intl.DateTimeFormat(LANGUAGE, { month: style, timeZone: 'UTC' });
const [shortName, longName] = [name('short'), name('long')];

function month(key: string, income?: ExobiologyIncome): Month {
  const [year, number] = key.split('-').map(Number);
  const start = new Date(Date.UTC(year, number - 1, 1));
  return {
    key,
    short: shortName.format(start).slice(0, 3),
    long: `${longName.format(start)} ${year}`,
    samples: income?.samples_cr ?? 0,
    scans: income?.scans_cr ?? 0,
  };
}

/** Every month with a sale, newest first. */
export function everyMonth(income: readonly ExobiologyIncome[]): Month[] {
  return income.map((one) => month(one.month, one)).reverse();
}

/** The last months up to the newest journal, those without a sale too. */
export function lastMonths(holding: ExobiologyHolding): Month[] {
  if (!holding.read_to) return [];
  const end = new Date(holding.read_to);
  const byKey = new Map(holding.income.map((one) => [one.month, one]));
  return Array.from({ length: CHART_MONTHS }, (_, place) => {
    const start = new Date(
      Date.UTC(
        end.getUTCFullYear(),
        end.getUTCMonth() - CHART_MONTHS + 1 + place,
        1,
      ),
    );
    const key = start.toISOString().slice(0, 7);
    return month(key, byKey.get(key));
  });
}

/** The top of the chart: the next round number above the best month. */
export function chartTop(months: readonly Month[]): number {
  const best = Math.max(0, ...months.map((one) => one.samples + one.scans));
  if (best === 0) return 1;
  const size = 10 ** Math.floor(Math.log10(best));
  return [1, 2, 4, 5, 10]
    .map((step) => step * size)
    .find((top) => top >= best)!;
}

/** A figure on the chart's scale: "50 M", "2.5 M". */
export function axis(amount: number): string {
  return credits(amount).replace(/\.0 M$/u, ' M');
}

/** What a column of the chart stands for. */
export function monthLine(one: Month, called = one.long): string {
  if (one.samples + one.scans === 0) return `${called}: nothing sold`;
  return `${called}: ${credits(one.samples)} from samples, ${credits(one.scans)} from scans`;
}
