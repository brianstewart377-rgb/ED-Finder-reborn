// What a port sells, of the 55 goods construction sites ask for: the words and
// the sorting. What is sold is Plan's own answer (apps/api/src/edfinder_api/cpe/goods.py);
// nothing here works that out.
import { figure, LANGUAGE } from '$lib/words/figures';
import type {
  EconomyV1,
  PlanCatalogueV1,
  PlanFacilityV1,
  PlanGoodV1,
  PlanGoodsReadV1,
  PlanMarketOpenersV1,
  PlanPortGoodsV1,
} from '$lib/api/client';
import { economyWords } from './economy-presentation';
import { facilityKind } from './facility-names';
import { ordinal } from './presentation';

export type Place = 'orbital' | 'surface';

/** The catalogue's part about goods. */
export interface GoodsTable {
  goods: readonly PlanGoodV1[];
  read: PlanGoodsReadV1;
  openers: PlanMarketOpenersV1 | null;
}

/** Null from an older release of the API, which sends none: the page then
 * says nothing about goods. */
export function goodsTable(
  catalogue: PlanCatalogueV1 | null | undefined,
): GoodsTable | null {
  return catalogue?.goods?.length && catalogue.goods_read
    ? {
        goods: catalogue.goods,
        read: catalogue.goods_read,
        openers: catalogue.market_openers ?? null,
      }
    : null;
}

const day = (date: string, year: boolean) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(LANGUAGE, {
    day: 'numeric',
    month: 'long',
    ...(year ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });

/** "From 6,810 real ports, read 10 December to 22 December 2026." */
export function readWords(read: PlanGoodsReadV1): string {
  return `From ${figure(read.ports)} real ports, read ${day(read.first, false)} to ${day(read.last, true)}.`;
}

/** Why the list is as it is, wherever goods are shown. */
export const DECIDES = 'Its two strongest economies decide this';
export function decidesHelp(read: PlanGoodsReadV1): string {
  return `A port sells what its two strongest economies make, however weak they are. A weaker one's goods are sold too, unless another economy there uses them up. ${readWords(read)}`;
}

/** What nobody may take the list for. */
export const LITTLE_AT_FIRST = 'A new port has little of each at first.';

/** "Refinery", "Refinery and Industrial", "A, B and C". */
export function listed(words: readonly string[], joining = 'and'): string {
  return words.length < 2
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} ${joining} ${words.at(-1)}`;
}

/** Two economies level, or one weak link apart. Real ports sell the goods of
 * a second economy 5 points ahead as surely as of one 50 ahead (what-ports-
 * sell.md), so that is no warning, only what one more build could change.
 * Null where the lead is more. */
export function closeWords(
  port: Pick<PlanPortGoodsV1, 'deciding' | 'level' | 'lead'>,
  economies: readonly EconomyV1[],
): string | null {
  if (port.level.length)
    return `${listed(port.level.map(economyWords))} are level${port.deciding.length ? ' for second place' : ''}.`;
  if (port.lead === null || port.lead > 5) return null;
  const third = [...economies]
    .filter((economy) => !port.deciding.includes(economy.name))
    .sort((a, b) => b.strength - a.strength)[0];
  return third
    ? `${economyWords(port.deciding[1])} is ${port.lead} ${port.lead === 1 ? 'point' : 'points'} ahead of ${economyWords(third.name)}: enough, until one more build for ${economyWords(third.name)}.`
    : null;
}

/** The economies there that make a good, strongest first. */
function makersOf(
  good: PlanGoodV1,
  place: Place,
  economies: readonly EconomyV1[],
): string[] {
  const rule = good[place];
  return economies
    .filter(
      (economy) =>
        economy.strength > 0 &&
        (rule.made_by.includes(economy.name) ||
          rule.sometimes.includes(economy.name)),
    )
    .map((economy) => economy.name);
}

export interface SoldGroup {
  /** The economy they come with. */
  economy: string;
  goods: PlanGoodV1[];
}

/** What the port sells, each good under the strongest economy there that
 * makes it, strongest economy first. */
export function soldGroups(
  port: PlanPortGoodsV1,
  table: GoodsTable,
  place: Place,
  economies: readonly EconomyV1[],
): SoldGroup[] {
  const groups = new Map<string, PlanGoodV1[]>(
    economies.map((economy) => [economy.name, []]),
  );
  for (const good of table.goods) {
    if (!port.sells.includes(good.symbol)) continue;
    // One of the two that decide, before a weaker one.
    const makers = makersOf(good, place, economies);
    const by = makers.find((name) => port.deciding.includes(name)) ?? makers[0];
    if (by) groups.get(by)?.push(good);
  }
  return [...groups]
    .filter(([, goods]) => goods.length)
    .map(([economy, goods]) => ({ economy, goods }));
}

export interface PerhapsLine {
  good: PlanGoodV1;
  /** "62 in 100", or nothing where only the government decides. */
  chance: string | null;
  why: string;
}

/** The goods it may sell, the likeliest first, each with what is in doubt. */
export function perhapsLines(
  port: PlanPortGoodsV1,
  table: GoodsTable,
  place: Place,
  economies: readonly EconomyV1[],
): PerhapsLine[] {
  const bySymbol = new Map(table.goods.map((good) => [good.symbol, good]));
  return port.perhaps.flatMap(({ symbol, chance }) => {
    const good = bySymbol.get(symbol);
    if (!good) return [];
    const makers = makersOf(good, place, economies);
    const users = economies
      .filter(
        (economy) =>
          economy.strength > 0 && good[place].used_by.includes(economy.name),
      )
      .map((economy) => economyWords(economy.name));
    const maker = makers[0];
    const at = economies.findIndex((economy) => economy.name === maker);
    const why = good.only_under.length
      ? `only under ${listed(good.only_under, 'or')}`
      : makers.every((name) => good[place].sometimes.includes(name))
        ? `only some ports with ${economyWords(maker ?? '')} have it`
        : users.length > 2
          ? `${users.length} economies here use it up`
          : users.length
            ? `${listed(users)} ${users.length === 1 ? 'uses' : 'use'} it up`
            : `${economyWords(maker ?? '')} is only ${ordinal(at + 1)} here`;
    return [{ good, chance: chance === null ? null : `${chance} in 100`, why }];
  });
}

export interface NotSoldLine {
  why: string;
  goods: PlanGoodV1[];
}

/** The goods it will not sell, by the reason. */
export function notSold(
  port: PlanPortGoodsV1,
  table: GoodsTable,
  place: Place,
  economies: readonly EconomyV1[],
): NotSoldLine[] {
  const named = new Set([
    ...port.sells,
    ...port.too_close,
    ...port.perhaps.map((item) => item.symbol),
  ]);
  const elsewhere: PlanGoodV1[] = [];
  const usedUp: PlanGoodV1[] = [];
  const none: PlanGoodV1[] = [];
  for (const good of table.goods) {
    if (named.has(good.symbol)) continue;
    const rule = good[place];
    if (!rule.made_by.length && !rule.sometimes.length) elsewhere.push(good);
    else if (makersOf(good, place, economies).length) usedUp.push(good);
    else none.push(good);
  }
  return [
    { why: 'No economy here makes', goods: none },
    { why: 'Made here, and used up here', goods: usedUp },
    {
      why:
        place === 'orbital'
          ? 'Only ports on the ground sell'
          : 'Only ports in orbit sell',
      goods: elsewhere,
    },
  ].filter((line) => line.goods.length);
}

/** "A Comm Station or Relay Station at this body opens it, or a Space Bar,
 * Outpost hub or Tourist installation anywhere in the system." */
export function opensWords(
  openers: PlanMarketOpenersV1,
  facilities: readonly PlanFacilityV1[],
): string {
  const words = (ids: readonly string[]) =>
    listed(
      ids.flatMap((id) => {
        const facility = facilities.find((item) => item.id === id);
        if (!facility) return [];
        return /(Station|Bar)$/.test(facility.name)
          ? [facility.name]
          : [`${facility.name} ${facilityKind(facility)}`];
      }),
      'or',
    );
  return `A ${words(openers.linked)} at this body opens it, or a ${words(openers.system)} anywhere in the system.`;
}

export interface ShopLine {
  good: PlanGoodV1;
  /** The ports that sell it, in the plan's order. */
  sells: string[];
  /** Those that may. */
  perhaps: string[];
}

export interface SystemShop {
  sold: ShopLine[];
  /** No port is sure to, and one may. */
  perhaps: ShopLine[];
  none: ShopLine[];
}

/** The whole system as one shop: which goods some port sells, and which none
 * does. A port with no market sells nothing. */
export function systemShop(
  ports: readonly PlanPortGoodsV1[],
  table: GoodsTable,
): SystemShop {
  const open = ports.filter((port) => port.market);
  const lines = table.goods.map((good) => ({
    good,
    sells: open
      .filter((port) => port.sells.includes(good.symbol))
      .map((port) => port.site_id),
    perhaps: open
      .filter(
        (port) =>
          port.too_close.includes(good.symbol) ||
          port.perhaps.some((item) => item.symbol === good.symbol),
      )
      .map((port) => port.site_id),
  }));
  return {
    sold: lines.filter((line) => line.sells.length),
    perhaps: lines.filter((line) => !line.sells.length && line.perhaps.length),
    none: lines.filter((line) => !line.sells.length && !line.perhaps.length),
  };
}
