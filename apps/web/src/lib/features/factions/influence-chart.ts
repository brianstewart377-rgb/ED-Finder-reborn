// Where the lines of the influence chart go. Kept apart from the drawing, so
// that it can be tested without a browser.
import type { FactionReading } from '$lib/api/client';
import { day, percent } from './factions';

/** What is drawn when a faction's share is not in a reading: a gap. */
export function linePath(
  readings: readonly FactionReading[],
  name: string,
  x: (at: number) => number,
  y: (share: number) => number,
): string {
  let path = '';
  let on = false;
  readings.forEach(({ shares }, at) => {
    const share = shares[name];
    if (share === undefined) {
      on = false;
      return;
    }
    path += `${on ? 'L' : 'M'}${x(at).toFixed(1)} ${y(share).toFixed(1)}`;
    on = true;
  });
  return path;
}

/** The top of the scale: the next whole ten above the largest share. */
export function chartTop(readings: readonly FactionReading[]): number {
  const largest = Math.max(
    0.05,
    ...readings.flatMap(({ shares }) => Object.values(shares)),
  );
  return Math.min(1, Math.ceil(largest * 10 - 1e-9) / 10);
}

/** How far along each reading stands, from 0 to 1, by its time. */
export function alongTime(readings: readonly FactionReading[]): number[] {
  const times = readings.map(({ read_at }) => Date.parse(read_at));
  const first = times[0];
  const span = times[times.length - 1] - first;
  return times.map((time) => (span > 0 ? (time - first) / span : 0.5));
}

/** A few of the readings to name under the chart: the first, the last, and
 * what stands far enough from the others between them. */
export function namedDays(along: readonly number[], most: number): number[] {
  const apart = 1 / most;
  const last = along.length - 1;
  const named = [0];
  for (let at = 1; at < last; at += 1)
    if (
      along[at] - along[named[named.length - 1]] >= apart &&
      along[last] - along[at] >= apart
    )
      named.push(at);
  if (last > 0) named.push(last);
  return named;
}

/** One reading in a line of words, the largest share first. */
export function readingLine(reading: FactionReading): string {
  const shares = Object.entries(reading.shares)
    .sort(([, a], [, b]) => b - a)
    .map(([name, share]) => `${name} ${percent(share)}`);
  return `${day(reading.read_at)}: ${shares.join(', ')}`;
}
