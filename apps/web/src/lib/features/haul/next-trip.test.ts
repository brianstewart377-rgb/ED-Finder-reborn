import { describe, expect, it } from 'vitest';
import type { HaulAnswer, HaulGood } from '$lib/api/client';
import { loadsOf, nextTrip, tripWords } from './next-trip';

const ONE = 'Test Commander One';
const TWO = 'Test Commander Two';
const OF_ONE = '3700000011';
const OF_TWO = '3700000012';

/** A good: what is left of it, and what each carrier holds. */
const good = (name: string, left: number, one = 0, two = 0): HaulGood => ({
  symbol: name.toLowerCase(),
  name,
  required: left + 100,
  provided: 100,
  left,
  carrier: one + two,
  to_buy: Math.max(0, left - one - two),
  by_carrier: { [OF_ONE]: one, [OF_TWO]: two },
});

const carrier = (carrier_id: string, commander_name: string | null) => ({
  carrier_id,
  callsign: carrier_id === OF_ONE ? 'ABC-011' : 'ABC-012',
  commander_name,
  counted_t: 0,
});
const hold = (commander_name: string, hold_size_t: number) => ({
  commander_name,
  hold_size_t,
  hold_size_at: '2026-12-26T20:00:00Z',
});

type Known = Partial<HaulAnswer>;
const two = (ofOne: number, ofTwo: number): Known => ({
  my_commanders: [
    { journal_fid: 'F1', commander_name: ONE },
    { journal_fid: 'F2', commander_name: TWO },
  ],
  commanders: [hold(ONE, ofOne), hold(TWO, ofTwo)],
  carriers: [carrier(OF_ONE, ONE), carrier(OF_TWO, TWO)],
});
const alone = (hold_size_t: number | null): Known => ({
  my_commanders: [{ journal_fid: 'F1', commander_name: ONE }],
  commanders: hold_size_t === null ? [] : [hold(ONE, hold_size_t)],
  hold_size_t,
  carriers: [carrier(OF_ONE, ONE)],
});

const trip = (goods: HaulGood[], known: Known, owner: string | null = null) =>
  nextTrip({ goods }, known, owner);
const words = (
  goods: HaulGood[],
  known: Known,
  owner: string | null = null,
) => {
  const said = tripWords(trip(goods, known, owner));
  return said && [said.what, said.where].filter(Boolean).join(' ');
};

describe('one commander, one carrier', () => {
  it('finishes it in one trip when all of it is on the carrier and fits the hold', () => {
    const goods = [good('Steel', 500, 600), good('Water', 200, 200)];
    expect(trip(goods, alone(784))).toMatchObject({
      last: true,
      aboard: true,
      buy: [],
      trips: [
        {
          whose: null,
          hold_t: 784,
          tonnes: 700,
          from: [
            {
              carrier_id: OF_ONE,
              goods: [
                { name: 'Steel', tonnes: 500 },
                { name: 'Water', tonnes: 200 },
              ],
            },
          ],
        },
      ],
    });
    expect(words(goods, alone(784))).toBe(
      'One trip finishes it. All of it is on your carrier.',
    );
  });

  it('is one trip up to the last tonne of the hold, and not one more', () => {
    expect(trip([good('Steel', 784, 784)], alone(784))?.last).toBe(true);
    expect(trip([good('Steel', 785, 785)], alone(784))?.last).toBe(false);
  });

  it('says where it all is when it takes more trips, and what the next one takes', () => {
    const goods = [good('Water', 300, 300), good('Steel', 900, 900)];
    const next = trip(goods, alone(784));
    expect(next?.last).toBe(false);
    expect(next?.trips[0]).toMatchObject({
      tonnes: 784,
      from: [{ goods: [{ name: 'Steel', tonnes: 784 }] }],
    });
    expect(words(goods, alone(784))).toBe('All of it is on your carrier.');
  });

  it('says what is still to buy for the one trip, and where the rest is', () => {
    expect(words([good('Steel', 500, 600), good('Tea', 7)], alone(784))).toBe(
      'One trip finishes it. 7 t of Tea is still to buy. The rest is on your carrier.',
    );
    expect(
      words(
        [good('Steel', 500, 600), good('Tea', 7), good('Beer', 9)],
        alone(784),
      ),
    ).toBe(
      'One trip finishes it. 2 goods, 16 t, are still to buy. The rest is on your carrier.',
    );
  });

  it('counts what is still to buy into the hold', () => {
    const goods = [good('Steel', 780, 780), good('Tea', 7)];
    expect(trip(goods, alone(784))?.last).toBe(false);
    expect(words(goods, alone(784))).toBeNull();
  });

  it('says the trip alone when nothing is on a carrier', () => {
    expect(words([good('Tea', 7)], { hold_size_t: 784 })).toBe(
      'One trip finishes it.',
    );
    expect(words([good('Steel', 9_000)], alone(784))).toBeNull();
  });

  it('promises no trip without a cargo ship: a small one’s hold is not counted', () => {
    const goods = [good('Tea', 5, 5)];
    for (const known of [alone(null), alone(6)])
      expect(words(goods, known)).toBe('All of it is on your carrier.');
    expect(words([good('Tea', 5)], alone(null))).toBeNull();
  });

  it('says nothing of goods that no listed carrier is said to hold', () => {
    const goods = [{ ...good('Steel', 300, 300), by_carrier: undefined }];
    expect(trip(goods, alone(784))).toBeNull();
    expect(trip([good('Steel', 300, 300)], { hold_size_t: 784 })).toBeNull();
  });

  it('has nothing to say once nothing is left', () => {
    expect(trip([], alone(784))).toBeNull();
    expect(tripWords(null)).toBeNull();
  });
});

describe('two commanders, each with a carrier', () => {
  it('names the one whose carrier has it all and whose ship takes it', () => {
    expect(words([good('Steel', 700, 0, 700)], two(784, 1_232))).toBe(
      `One trip by ${TWO} finishes it. All of it is on their carrier.`,
    );
  });

  it('does not send the larger ship to the other’s carrier', () => {
    // 1,000 t on One's carrier: Two's ship would hold it, and cannot load it.
    const goods = [good('Steel', 1_000, 1_000)];
    const next = trip(goods, two(784, 1_232), TWO);
    expect(next?.last).toBe(false);
    expect(next?.trips).toMatchObject([{ whose: ONE, tonnes: 784 }]);
    expect(words(goods, two(784, 1_232), TWO)).toBe(
      `All of it is on ${ONE}'s carrier.`,
    );
  });

  it('is a trip each when it is on both carriers', () => {
    const goods = [good('Steel', 300, 318), good('Aluminium', 216, 0, 236)];
    const next = trip(goods, two(784, 1_232), TWO);
    expect(next?.trips.map(({ whose, tonnes }) => [whose, tonnes])).toEqual([
      [TWO, 216],
      [ONE, 300],
    ]);
    expect(words(goods, two(784, 1_232), TWO)).toBe(
      'One trip each finishes it. All of it is on your carriers.',
    );
  });

  it('sends one where one carrier has enough of all of it, whatever the other has', () => {
    const goods = [good('Steel', 300, 100, 300), good('Water', 10, 0, 10)];
    expect(trip(goods, two(784, 1_232))?.trips).toMatchObject([
      { whose: TWO, tonnes: 310, from: [{ carrier_id: OF_TWO }] },
    ]);
  });

  it('lets the one whose build it is go first, where both could', () => {
    const goods = [good('Steel', 300, 300, 300)];
    for (const owner of [ONE, TWO])
      expect(trip(goods, two(784, 1_232), owner)?.trips).toMatchObject([
        { whose: owner, tonnes: 300 },
      ]);
    expect(words([good('Tea', 7)], two(784, 1_232), TWO)).toBe(
      `One trip by ${TWO} finishes it.`,
    );
  });

  it('shares a good out that only both together have enough of', () => {
    const goods = [good('Steel', 900, 500, 600)];
    const next = trip(goods, two(784, 1_232));
    expect(next?.last).toBe(true);
    expect(
      next?.trips.reduce((all, one) => all + one.tonnes, 0),
      'nothing is loaded twice',
    ).toBe(900);
    for (const one of next!.trips)
      expect(one.tonnes).toBeLessThanOrEqual(one.hold_t!);
  });

  it('gives each no more of a good on both carriers than their ship holds', () => {
    // 1,500 t, more than one ship holds, and either carrier has more than that.
    const next = trip([good('Titanium', 1_500, 2_100, 1_300)], two(784, 784));
    expect(next?.trips.map(({ whose, tonnes }) => [whose, tonnes])).toEqual([
      [ONE, 716],
      [TWO, 784],
    ]);
    expect(tripWords(next)).toEqual({
      what: 'One trip each finishes it.',
      where: 'All of it is on your carriers.',
    });
    // A tonne more than both ships hold, and both are full.
    const more = trip([good('Titanium', 1_569, 2_100, 1_300)], two(784, 784));
    expect(more?.last).toBe(false);
    expect(more?.trips.map((one) => one.tonnes)).toEqual([784, 784]);
  });

  it('keeps room for the good that only one of them can bring the rest of', () => {
    // Two has 100 t of the Steel and so has to leave 600 t of it to One, whose
    // ship then takes no more than 184 t of the Water.
    const goods = [good('Water', 900, 900, 900), good('Steel', 700, 700, 100)];
    const next = trip(goods, two(784, 832));
    expect(next?.last).toBe(true);
    expect(next?.trips.reduce((all, one) => all + one.tonnes, 0)).toBe(1_600);
  });

  it('promises nothing of a commander whose cargo ship was not seen', () => {
    const goods = [good('Steel', 300, 300)];
    const known = { ...two(784, 1_232), commanders: [hold(TWO, 1_232)] };
    expect(words(goods, known)).toBe(`All of it is on ${ONE}'s carrier.`);
  });

  it('promises nothing from a carrier of which it is not known whose it is', () => {
    const goods = [good('Steel', 300, 300)];
    const known = { ...two(784, 1_232), carriers: [carrier(OF_ONE, null)] };
    expect(trip(goods, known)).toMatchObject({
      last: false,
      trips: [{ whose: null, hold_t: null, tonnes: 300 }],
    });
    expect(words(goods, known)).toBe('All of it is on your carrier.');
  });

  it('counts what is to buy into what room the ships have left', () => {
    const goods = [
      good('Steel', 784, 784),
      good('Water', 1_200, 0, 1_200),
      good('Tea', 32),
    ];
    expect(trip(goods, two(784, 1_232))?.last).toBe(true);
    expect(trip([...goods, good('Beer', 1)], two(784, 1_232))?.last).toBe(
      false,
    );
  });
});

describe('what to load now', () => {
  const loads = (goods: HaulGood[], known: Known) =>
    loadsOf(trip(goods, known)).map(
      (one) =>
        `${one.whose}: ${one.from
          .flatMap((from) => from.goods)
          .map((each) => `${each.name} ${each.tonnes}`)
          .join(', ')}`,
    );
  const SHIPS = two(784, 1_232);

  it('is a full ship for each, from their own carrier, also when it is not the last trip', () => {
    expect(
      loads([good('Steel', 3_000, 3_000), good('Aluminium', 2_000, 0, 2_000)], {
        ...SHIPS,
      }),
    ).toEqual([`${ONE}: Steel 784`, `${TWO}: Aluminium 1232`]);
  });

  it('is no half load while there is something to buy, and is one once there is not', () => {
    const some = [good('Steel', 300, 300), good('Aluminium', 2_000, 0, 2_000)];
    expect(loads([...some, good('Tea', 5_000)], SHIPS)).toEqual([
      `${TWO}: Aluminium 1232`,
    ]);
    expect(loads(some, SHIPS)).toEqual([
      `${ONE}: Steel 300`,
      `${TWO}: Aluminium 1232`,
    ]);
  });

  it('is a full ship also at the end, with a few tonnes still to buy, and nothing without a hold', () => {
    // The 20 t go in with the 700.
    const last = [good('Steel', 700, 700), good('Tea', 20)];
    expect(trip(last, SHIPS)?.last).toBe(true);
    expect(loads(last, SHIPS)).toEqual([]);
    const full = [good('Aluminium', 1_232, 0, 1_232), good('Tea', 20)];
    expect(loads(full, SHIPS)).toEqual([`${TWO}: Aluminium 1232`]);
    expect(loads([good('Steel', 700, 700)], alone(null))).toEqual([]);
    expect(loadsOf(null)).toEqual([]);
  });
});
