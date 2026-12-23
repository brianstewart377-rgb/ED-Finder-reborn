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

const plain = new Intl.NumberFormat(LANGUAGE);
const upTo = new Map<number, Intl.NumberFormat>();

/** A number as it is, with at most three decimals, or as many as said. */
export function figure(value: number, decimals?: number): string {
  if (decimals === undefined) return plain.format(value);
  let format = upTo.get(decimals);
  if (!format) {
    format = new Intl.NumberFormat(LANGUAGE, {
      maximumFractionDigits: decimals,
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
  });
}

/** A sum in millions, in short: 19010800 is "19.0 M", and 1643000000 is
 * "1,643 M" with no decimals. */
export const millions = (value: number, decimals = 1): string =>
  `${figureTo(value / 1_000_000, decimals)} M`;
