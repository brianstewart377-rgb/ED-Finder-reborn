// The last stops of a shopping list. The builds and the carrier are the made-up
// member's of cypress/fixtures/journeys/haul, the stations of a real answer.
import { describe, expect, it } from 'vitest';
import type {
  HaulAnswer,
  HaulBuild,
  HaulCarrierPlace,
  HaulSellersAnswer,
  MyRoute,
} from '$lib/api/client';
import { sameStops, stopsOf } from '$lib/features/route/my-route.svelte';
import haul from '../../../../cypress/fixtures/journeys/haul/haul.json';
import sellers from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import {
  carrierToBringTo,
  isThisList,
  sitesToBringTo,
  stillNeeded,
} from './bring-to';

const answer = sellers.within_150 as unknown as HaulSellersAnswer;
const { builds } = haul as unknown as HaulAnswer;
const bought = answer.stops[0].goods[0].symbol;
/** One that still needs `left` of a good that is bought, and is somewhere. */
const site = (build: HaulBuild, market_id: number, system = '10477373803') => ({
  ...build,
  market_id,
  system_id64: system,
  system_name: system === '10477373803' ? 'Sol' : 'Achenar',
  site_name: `Test Site ${market_id}`,
  needs: {
    ...build.needs,
    goods: [{ ...build.needs.goods[0], symbol: bought, left: 500 }],
  },
});

describe('where the goods go', () => {
  it('is each site that needs some of them, those of one system together', () => {
    const [one] = builds;
    const done = site(one, 4);
    done.needs.goods[0].left = 0;
    const other = site(one, 5);
    other.needs.goods[0].symbol = 'nothing_that_is_bought';
    const found = sitesToBringTo(
      [
        site(one, 1),
        site(one, 2, '164098653'),
        site(one, 3),
        done,
        other,
        { ...site(one, 6), system_id64: null },
      ],
      answer,
    );
    expect(found.map(({ market_id, system }) => [market_id, system])).toEqual([
      [1, 'Sol'],
      [3, 'Sol'],
      [2, 'Achenar'],
    ]);
    expect(found[0]).toMatchObject({ station: 'Test Site 1', goods: [] });
  });

  it('is the carrier a load is for, while it is known where that is', () => {
    const carrier = {
      carrier_id: '3700000007',
      callsign: 'AAA-000',
      system_id64: '10477373803',
      system_name: 'Sol',
    } as HaulCarrierPlace;
    expect(carrierToBringTo(carrier)).toEqual([
      {
        system_id64: '10477373803',
        system: 'Sol',
        market_id: 3700000007,
        station: 'AAA-000',
        goods: [],
      },
    ]);
    expect(carrierToBringTo({ ...carrier, system_id64: null })).toEqual([]);
    expect(carrierToBringTo(null)).toEqual([]);
  });

  it('makes no other list of one that ends at a carrier, and does of other shops or sites', () => {
    const carrier = carrierToBringTo({
      carrier_id: '3700000007',
      callsign: 'AAA-000',
      system_id64: '10477373803',
      system_name: 'Sol',
    } as HaulCarrierPlace);
    const [one, other] = [1, 2].map((id) =>
      sitesToBringTo([site(builds[0], id)], answer),
    );
    const sent = (to: typeof one, of = answer.stops) =>
      ({
        kind: 'buying',
        stops: stopsOf({ stops: of }, to),
        done: 1,
      }) as MyRoute;
    expect(isThisList(sent(carrier), answer, carrier, one)).toBe(true);
    expect(isThisList(sent(one), answer, carrier, one)).toBe(true);
    expect(isThisList(sent(carrier), answer, one, one)).toBe(true);
    expect(isThisList(sent(other), answer, one, one)).toBe(true);
    const more = [...one, ...other];
    expect(isThisList(sent(one), answer, more, more)).toBe(false);
    const turned = answer.stops.toReversed();
    expect(isThisList(sent(carrier, turned), answer, carrier, one)).toBe(false);
    // A site that is full leaves the list; a carrier stays in it.
    expect(stillNeeded(sent(carrier), one).stops.at(-1)).toEqual(carrier[0]);
  });

  it('comes last, never alone, and stops sent before it was there are the same', () => {
    const to = sitesToBringTo([site(builds[0], 1)], answer);
    const stops = stopsOf(answer, to);
    expect(stops.slice(-1)).toEqual(to);
    expect(stopsOf({ stops: [] }, to)).toEqual([]);
    expect(sameStops({ stops }, stops)).toBe(true);
    expect(sameStops({ stops: stopsOf(answer) }, stops)).toBe(true);
    const elsewhere = sitesToBringTo([site(builds[0], 2)], answer);
    expect(sameStops({ stops: stopsOf(answer, elsewhere) }, stops)).toBe(false);
  });

  it('is not another list once the first of two sites is full', () => {
    const to = sitesToBringTo([site(builds[0], 1), site(builds[0], 2)], answer);
    expect(to).toHaveLength(2);
    const shops = answer.stops.length;
    const sent = (done: number) =>
      ({ kind: 'buying', stops: stopsOf(answer, to), done }) as MyRoute;
    const left = to.slice(1);
    const now = stopsOf(answer, left);
    expect(sameStops(sent(1), now)).toBe(false);
    expect(sameStops(stillNeeded(sent(1), left), now)).toBe(true);
    expect(
      [1, shops, shops + 1, shops + 2].map(
        (done) => stillNeeded(sent(done), left).done,
      ),
    ).toEqual([1, shops, shops, shops + 1]);
    // Both are full; and nothing has changed.
    expect(sameStops(stillNeeded(sent(1), []), stopsOf(answer))).toBe(true);
    const same = sent(1);
    expect(stillNeeded(same, to)).toBe(same);
    // One that needs something since is another list.
    const more = [...to, ...sitesToBringTo([site(builds[0], 3)], answer)];
    expect(sameStops(stillNeeded(same, more), stopsOf(answer, more))).toBe(
      false,
    );
  });
});
