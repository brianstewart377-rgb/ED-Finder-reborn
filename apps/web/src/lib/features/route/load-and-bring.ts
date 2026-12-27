// "Load there, then bring it": what a trip takes from the member's own
// carriers, and the building site it is for, as the next stops in EDMC.
import type { HaulCarrierPlace, RouteStop } from '$lib/api/client';
import { carrierSystem } from '$lib/features/haul/carrier-where';
import { tonnes } from '$lib/features/haul/haul';
import { WORDS_MAX, wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';

/** What is taken from one carrier. */
export type ToLoad = Readonly<{
  carrier_id: string;
  goods: readonly Readonly<{ name: string; tonnes: number }>[];
}>;

export type Site = Readonly<{
  system_id64?: string | null;
  system_name?: string | null;
  site_name?: string | null;
}>;

/** "Buy at Daedalus: Steel 300 t, Titanium 200 t", and with no room for all of
 *  them "and 4 more goods" at the end. */
export function withGoods(
  all: string,
  goods: ToLoad['goods'],
  room = WORDS_MAX,
): string {
  for (let named = goods.length; named; named -= 1) {
    const list = goods
      .slice(0, named)
      .map((one) => `${one.name} ${tonnes(one.tonnes)}`)
      .join(', ');
    const left = goods.length - named;
    const more = left
      ? ` and ${left} more ${left === 1 ? 'good' : 'goods'}`
      : '';
    const words = `${all}: ${list}${more}`;
    if (words.length <= room) return words;
  }
  return all;
}

type Loading = { callsign: string; goods: ToLoad['goods'] };

/** What is loaded in one system, in so many letters. */
const loadsWords = (loads: readonly Loading[], room: number): string => {
  const each = Math.floor((room - 2 * (loads.length - 1)) / loads.length);
  return loads
    .map(({ callsign, goods }) => {
      const sum = goods.reduce((all, one) => all + one.tonnes, 0);
      return withGoods(`Load ${tonnes(sum)} at ${callsign}`, goods, each);
    })
    .join('. ');
};

/** A stop for each carrier's system, and one for the site. None where a carrier
 *  or the site is in a system that nobody knows, for half of a way is none; and
 *  none where all of it is in one system: then there is nowhere to fly to. */
export function loadAndBring(
  loads: readonly ToLoad[],
  site: Site,
  carriers: readonly HaulCarrierPlace[],
): RouteStop[] {
  if (!site.system_id64 || !site.system_name) return [];
  const at: { system_id64: string; system: string; loads: Loading[] }[] = [];
  for (const { carrier_id, goods } of loads) {
    const carrier = carriers.find((one) => one.carrier_id === carrier_id);
    const system = carrier && carrierSystem(carrier);
    if (!carrier?.system_id64 || !system) return [];
    const load = { callsign: carrier.callsign, goods };
    const same = at.find((one) => one.system_id64 === carrier.system_id64);
    if (same) same.loads.push(load);
    else at.push({ system_id64: carrier.system_id64, system, loads: [load] });
  }
  // What is loaded in the site's own system is no stop of its own, and last.
  const here = at.find((one) => one.system_id64 === site.system_id64);
  const away = at.filter((one) => one !== here);
  if (!away.length) return [];
  const bring = `Deliver at ${site.site_name ?? 'the building site'}`;
  return [
    ...away.map(({ loads: these, ...stop }) => ({
      ...stop,
      words: wordsForAStop(loadsWords(these, WORDS_MAX)),
    })),
    {
      system_id64: site.system_id64,
      system: site.system_name,
      // Where to first: a long list is not to push that out.
      words: wordsForAStop(
        here
          ? `${bring}. Before that: ${loadsWords(here.loads, WORDS_MAX - bring.length - 15)}`
          : bring,
      ),
    },
  ];
}
