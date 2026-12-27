// "Load there, then bring it": what a trip takes from the member's own
// carriers, and the building site it is for, as the next stops in EDMC.
import type { HaulCarrierPlace, RouteStop } from '$lib/api/client';
import { carrierSystem } from '$lib/features/haul/carrier-where';
import { tonnes } from '$lib/features/haul/haul';
import { wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';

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

/** "Load 500 t at ABC-011: Steel 300 t, Titanium 200 t". */
const loadWords = (callsign: string, goods: ToLoad['goods']): string =>
  `Load ${tonnes(goods.reduce((sum, one) => sum + one.tonnes, 0))} at ${callsign}: ${goods
    .map((one) => `${one.name} ${tonnes(one.tonnes)}`)
    .join(', ')}`;

/** A stop for each carrier's system, and one for the site. None where a carrier
 *  or the site is in a system that nobody knows, for half of a way is none; and
 *  none where all of it is in one system: then there is nowhere to fly to. */
export function loadAndBring(
  loads: readonly ToLoad[],
  site: Site,
  carriers: readonly HaulCarrierPlace[],
): RouteStop[] {
  if (!site.system_id64 || !site.system_name) return [];
  const bring: RouteStop = {
    system_id64: site.system_id64,
    system: site.system_name,
    words: wordsForAStop(`Deliver at ${site.site_name ?? 'the building site'}`),
  };
  const at: { system_id64: string; system: string; words: string[] }[] = [];
  for (const load of loads) {
    const carrier = carriers.find((one) => one.carrier_id === load.carrier_id);
    const system = carrier && carrierSystem(carrier);
    if (!carrier?.system_id64 || !system) return [];
    const words = loadWords(carrier.callsign, load.goods);
    const same = at.find((one) => one.system_id64 === carrier.system_id64);
    if (same) same.words.push(words);
    else at.push({ system_id64: carrier.system_id64, system, words: [words] });
  }
  // What is loaded in the site's own system is no stop of its own, and last.
  const here = at.filter((one) => one.system_id64 === site.system_id64);
  const away = at.filter((one) => !here.includes(one));
  if (!away.length) return [];
  return [
    ...away.map(({ words, ...one }) => ({
      ...one,
      words: wordsForAStop(words.join('. ')),
    })),
    {
      ...bring,
      words: wordsForAStop(
        [...here.flatMap((one) => one.words), bring.words].join('. '),
      ),
    },
  ];
}
