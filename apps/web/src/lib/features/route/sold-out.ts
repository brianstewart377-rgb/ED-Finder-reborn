// What to buy at a stop that was gone from the shelf when a player last looked.
import type { RouteSoldOut, RouteStop } from '$lib/api/client';
import { ago } from '$lib/features/haul/carrier-link';
import { thisMinute } from '$lib/words/this-minute';

/** "Steel and Titanium sold out 20 minutes ago", or null when all of it was
 *  still there, as far as anybody knows. */
export function soldOutText(
  stop: Pick<RouteStop, 'market_id' | 'goods'>,
  soldOut: readonly RouteSoldOut[],
  now: Date = thisMinute(),
): string | null {
  const here = soldOut.filter((one) => one.market_id === stop.market_id);
  const names = (stop.goods ?? [])
    .filter((good) => here.some((one) => one.symbol === good.symbol))
    .map((good) => good.name);
  if (!names.length) return null;
  const said =
    names.length > 3
      ? [...names.slice(0, 2), `${names.length - 2} more`]
      : names;
  const goods = [said.slice(0, -1).join(', '), said.at(-1)]
    .filter(Boolean)
    .join(' and ');
  return `${goods} sold out ${ago(here[0].seen_at, now.valueOf())}`;
}
