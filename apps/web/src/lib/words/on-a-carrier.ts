// What is said of the jumps that a carrier made, wherever jumps are counted: the front
// page, the flight log's days and trips, and the year. The number is every jump, as
// the game counts them, and how many of them a carrier made stands beside it.
import { counted, figure } from './figures';

/** What stands beside the light years they flew: the game counts no light year of
 *  a carrier's jump, so neither do we. Nothing where it is none, or not known. */
export const andOnACarrier = (lightYears: number): string | undefined =>
  Math.round(lightYears) > 0
    ? `And ${counted(Math.round(lightYears), 'light year', 'light years')} on a carrier`
    : undefined;

/** Said after the number of jumps, where a carrier made some of them or all. */
export const madeByACarrier = ({
  jumps,
  carrier_jumps: carriers,
}: Readonly<{ jumps: number; carrier_jumps: number }>): string | undefined =>
  carriers
    ? `${carriers < jumps ? `${figure(carriers)} of them ` : ''}on a carrier`
    : undefined;

/** A day's jumps that a carrier made, and how far: the jumps are all of them, as the
 * game counts them, and the light years are only those they flew. */
export const carrierInWords = ({
  jumps,
  carrier_jumps: carriers,
  carried_ly,
}: Readonly<{
  jumps: number;
  carrier_jumps: number;
  carried_ly: number;
}>): string | undefined => {
  if (!carriers) return undefined;
  const which =
    carriers < jumps
      ? `${figure(carriers)} of the jumps ${carriers === 1 ? 'was' : 'were'}`
      : jumps === 1
        ? 'The jump was'
        : 'All the jumps were';
  const far = Math.round(carried_ly);
  return `${which} on a carrier${far ? `: ${counted(far, 'more light year', 'more light years')}` : ''}`;
};
