// One load of a carrier, as Where to buy takes it.
import type {
  HaulGood,
  HaulSellersAnswer,
  HaulTable,
  RouteStop,
} from '$lib/api/client';
import type { FoundSearch } from './haul';
import type { LoadGood } from './loads';

export interface LoadToBuy {
  /** "Load 1 for ABC-011" */
  about: string;
  needs: HaulTable;
  /** The system it is for, by its number. */
  system: string | null;
  /** The carrier it is for, as the last stop. */
  bringTo?: readonly RouteStop[];
  /** What the panel has looked up already, so that nothing is asked twice. */
  found: FoundSearch<HaulSellersAnswer> | null;
}

/** The goods to buy and how much, in one word: what a search is known by. */
export const goodsKey = (
  goods: readonly Pick<HaulGood, 'symbol' | 'to_buy'>[],
): string =>
  goods
    .filter((good) => good.to_buy > 0)
    .map((good) => `${good.symbol}:${good.to_buy}`)
    .sort()
    .join(',');

/** A load as a table of goods, all of it still to buy. */
export function loadTable(
  goods: readonly LoadGood[],
  names: ReadonlyMap<string, string>,
): HaulTable {
  const total = goods.reduce((sum, good) => sum + good.tonnes, 0);
  return {
    goods: goods.map(({ symbol, tonnes }) => ({
      symbol,
      name: names.get(symbol) ?? null,
      required: tonnes,
      provided: 0,
      left: tonnes,
      carrier: 0,
      to_buy: tonnes,
      by_carrier: {},
    })),
    left_t: total,
    to_buy_t: total,
    trips: null,
  };
}
