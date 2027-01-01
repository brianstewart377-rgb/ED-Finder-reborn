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

/** Under "6 Jumps, 206 Light years flown": "1 of the 6 on a carrier: 47 more light
 * years". The jumps there are all of them, the light years only those they flew. */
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
    jumps === 1
      ? 'On a carrier'
      : `${carriers < jumps ? `${figure(carriers)} of the ${figure(jumps)}` : `All ${figure(jumps)}`} on a carrier`;
  const far = Math.round(carried_ly);
  return `${which}${far ? `: ${counted(far, 'more light year', 'more light years')}` : ''}`;
};
