import { describe, expect, it } from 'vitest';
import {
  RECORDED_NAMES,
  recorded,
} from '$lib/features/explore/economy-fixtures';
import { economiesLabel } from '$lib/features/explore/economy-words';
import { onTheGround } from '$lib/words/facilities';
import catalogue from './__fixtures__/plan-propose-real.json';
import {
  adviceWords,
  askOf,
  planHereQuery,
  readFindAdvice,
  withoutFindAdvice,
} from './find-advice';

const all = RECORDED_NAMES.flatMap((name) => [...recorded(name).results]);
const read = (query: string) => readFindAdvice(new URLSearchParams(query));
const refinery = recorded('refinery-near-sol').results[0];

describe('what Find advised, in Plan’s address', () => {
  it('comes back whole for every recorded result', () => {
    for (const system of all) {
      const query = planHereQuery(system);
      expect(new URLSearchParams(query).get('system')).toBe(system.id64);
      const pick = system.card?.picks[0];
      const advice = read(query);
      if (!pick) {
        expect(advice).toBeNull();
        continue;
      }
      expect(advice?.body).toBe(pick.body.id);
      expect(advice?.builds.map((one) => one.economy)).toEqual(pick.economies);
      const words = adviceWords(advice!, 'body 2');
      expect(words).toContain(
        `${economiesLabel(pick.economies)} at body 2, a port`,
      );
      expect(words).not.toMatch(/undefined|null|_|\*/u);
    }
  });

  it('reads as Find says it, with the member’s own count where there is one', () => {
    expect(adviceWords(read(planHereQuery(refinery))!, 'body 2')).toBe(
      'Refinery at body 2, a port and 7 Refinery hubs',
    );
    const mine = {
      ground: { slots: 1, bodies: 1 },
      orbital: { slots: 0, bodies: 0 },
      at: () => ({ ground: 1, orbital: null }),
    };
    expect(adviceWords(read(planHereQuery(refinery, mine))!, 'body 2')).toBe(
      'Refinery at body 2, a port and 1 Refinery hub',
    );
  });

  it('says of an economy with no slot of its own what the port gives it, not a hub in orbit', () => {
    const says = (find: string) =>
      adviceWords(readFindAdvice(new URLSearchParams({ find }))!, 'body 2');
    expect(says('5.Industrial*industrial_facility*0.Refinery*refinery*2')).toBe(
      'Industrial + Refinery at body 2, a port and 2 Refinery hubs. Industrial is only what the port starts with',
    );
    expect(says('5.Refinery*refinery*0')).toBe(
      'Refinery at body 2, a port. Refinery is only what the port starts with',
    );
    // What is built in orbit is still said to be there.
    expect(says('5.Tourism*tourism_installation*0')).toBe(
      'Tourism at body 2, a port and Tourist installations in orbit',
    );
  });

  it('knows what stands on the ground, by the catalogue', () => {
    for (const { id, allowed_location } of catalogue.facilities)
      expect([id, onTheGround(id)]).toEqual([
        id,
        allowed_location === 'surface',
      ]);
  });

  it('says nothing for a system with no advice, or an address that was changed', () => {
    expect(read(planHereQuery({ id64: '42', card: null }))).toBeNull();
    for (const find of [
      '',
      '5',
      'x.Refinery*refinery*7',
      '5.Refining*refinery*7',
      '5.Refinery*<b>*7',
      '5.Refinery*constructor*7',
      '5.Refinery*refinery*700',
      '5.Refinery*refinery',
      '5.Refinery*refinery*7.Refinery*refinery*7.Refinery*refinery*7',
    ])
      expect(read(new URLSearchParams({ find }).toString())).toBeNull();
  });

  it('is taken out of the address, and the rest stays', () => {
    const url = new URL(
      `http://localhost/build/plan?${planHereQuery(refinery)}&tab=build-order`,
    );
    expect(withoutFindAdvice(url).search).toBe(
      `?system=${refinery.id64}&tab=build-order`,
    );
  });

  it('is a request the solver can take, one economy or two', () => {
    expect(
      askOf(
        read('find=5.Industrial*industrial_facility*3.Refinery*refinery*4')!,
      ),
    ).toEqual({ body_ref: '5', first: 'Industrial', second: 'Refinery' });
    expect(askOf(read('find=5.Refinery*refinery*7')!).second).toBe('');
  });
});
