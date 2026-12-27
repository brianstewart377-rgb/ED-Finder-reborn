/**
 * How the site writes a number, everywhere: "18,476", "4.2". British, like its
 * words, whatever language the browser is set to. (Until 23 December 2026 some
 * parts followed the browser, so a German one showed "18.476 t" on Haul beside
 * "18,476" on the Map.)
 *
 * Numbers are written with these; eslint.config.js refuses `toLocaleString`.
 * Dates are written with `Intl.DateTimeFormat(LANGUAGE, ...)`.
 */
export const LANGUAGE = 'en-GB';

/** What rounds to nothing is "0", and never "-0". */
const signDisplay = 'negative';
const plain = new Intl.NumberFormat(LANGUAGE, { signDisplay });
const upTo = new Map<number, Intl.NumberFormat>();

/** A number as it is, with at most three decimals, or as many as said. */
export function figure(value: number, decimals?: number): string {
  if (decimals === undefined) return plain.format(value);
  let format = upTo.get(decimals);
  if (!format) {
    format = new Intl.NumberFormat(LANGUAGE, {
      maximumFractionDigits: decimals,
      signDisplay,
    });
    upTo.set(decimals, format);
  }
  return format.format(value);
}

/** A number with exactly so many decimals: "4.0". */
export function figureTo(value: number, decimals: number): string {
  return value.toLocaleString(LANGUAGE, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    signDisplay,
  });
}

/** "1 system", "2 systems", "0 systems". For a word with another plural, that
 * too: counted(2, 'entry', 'entries'). */
export function counted(number: number, one: string, more = `${one}s`): string {
  return `${figure(number, 0)} ${number === 1 ? one : more}`;
}

/** How many people live somewhere: "1,234" under ten thousand, then "12.3
 * thousand" and "1.2 million". 999,999 is "1 million". */
export function peopleWords(people: number): string {
  if (people < 10_000) return figure(people);
  return new Intl.NumberFormat(LANGUAGE, {
    notation: 'compact',
    compactDisplay: 'long',
    maximumSignificantDigits: people < 1_000_000 ? 3 : 2,
  }).format(people);
}

/** A sum in millions, in short: 19010800 is "19.0 M", and 1643000000 is
 * "1,643 M" with no decimals. */
export const millions = (value: number, decimals = 1): string =>
  `${figureTo(value / 1_000_000, decimals)} M`;
